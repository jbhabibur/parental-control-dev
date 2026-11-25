package com.childapp // Defines the app's package namespace

import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import com.facebook.react.bridge.*
import java.text.SimpleDateFormat
import java.util.*

class UsageTrackerModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "UsageTrackerModule"

    // 1. Check all 5 mandatory permissions
    @ReactMethod
    fun checkAllPermissions(promise: Promise) {
        try {
            val map = Arguments.createMap()
            map.putBoolean("usageStats", hasUsageStatsPermission())
            map.putBoolean("overlay", hasOverlayPermission())
            map.putBoolean("accessibility", isAccessibilityServiceEnabled())
            map.putBoolean("batteryOptimization", isBatteryOptimizationIgnored())
            map.putBoolean("deviceAdmin", isDeviceAdminActive())
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("PERM_CHECK_ERROR", e.message)
        }
    }

    // 2. Open Android System Settings for each permission
    @ReactMethod
    fun openPermissionSettings(type: String) {
        val context = reactApplicationContext
        try {
            if (type == "DEVICE_ADMIN") {
                val adminComponent = ComponentName(context, MyDeviceAdminReceiver::class.java)
                val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                    putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
                    putExtra(
                        DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                        "Activate Device Admin to prevent unauthorized removal."
                    )
                }
                val activity = reactApplicationContext.currentActivity
                if (activity != null) {
                    activity.startActivityForResult(intent, 1001)
                } else {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                }
                return
            }

            val intent = when (type) {
                "USAGE_STATS" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
                "OVERLAY" -> Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${context.packageName}")
                )
                "ACCESSIBILITY" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                "BATTERY" -> Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:${context.packageName}")
                )
                else -> Intent(Settings.ACTION_SETTINGS)
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        } catch (e: Exception) {
            // Fallback to Security Settings if direct Device Admin prompt is restricted by OEM
            val fallbackIntent = Intent(Settings.ACTION_SECURITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallbackIntent)
        }
    }

    // 3. Save updated blocked packages from Socket.IO into SharedPreferences for AccessibilityService
    @ReactMethod
    fun updateBlockedPackages(packages: ReadableArray) {
        val set = mutableSetOf<String>()
        for (i in 0 until packages.size()) {
            packages.getString(i)?.let { set.add(it) }
        }
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        prefs.edit().putStringSet("blockedPackages", set).apply()
    }

    // 3b. Enable or disable blocking new app installations from any source
    @ReactMethod
    fun setInstallBlockingEnabled(enabled: Boolean) {
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        prefs.edit().putBoolean("blockAppInstall", enabled).apply()
    }

    // 4. Query foreground app sessions from UsageStatsManager
    @ReactMethod
    fun getTodayUsageSessions(promise: Promise) {
        try {
            if (!hasUsageStatsPermission()) {
                promise.resolve(Arguments.createArray())
                return
            }

            val usageStatsManager = reactApplicationContext
                .getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager

            val cal = Calendar.getInstance()
            val endTime = cal.timeInMillis
            cal.set(Calendar.HOUR_OF_DAY, 0)
            cal.set(Calendar.MINUTE, 0)
            cal.set(Calendar.SECOND, 0)
            cal.set(Calendar.MILLISECOND, 0)
            val startTime = cal.timeInMillis

            val events = usageStatsManager.queryEvents(startTime, endTime)
            val event = UsageEvents.Event()

            val activeStarts = mutableMapOf<String, Long>()
            val sessionsArray = Arguments.createArray()
            val isoFormat = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (pkg == reactApplicationContext.packageName) continue

                when (event.eventType) {
                    UsageEvents.Event.ACTIVITY_RESUMED -> {
                        activeStarts[pkg] = event.timeStamp
                    }
                    UsageEvents.Event.ACTIVITY_PAUSED -> {
                        val startedAt = activeStarts.remove(pkg)
                        if (startedAt != null && event.timeStamp > startedAt) {
                            val durationMs = event.timeStamp - startedAt
                            val durationMins = (durationMs / 60000L).toInt()
                            if (durationMs >= 30_000L) {
                                val sessionMap = Arguments.createMap()
                                sessionMap.putString("packageName", pkg)
                                sessionMap.putString("startTime", isoFormat.format(Date(startedAt)))
                                sessionMap.putString("endTime", isoFormat.format(Date(event.timeStamp)))
                                sessionMap.putInt("durationMinutes", maxOf(1, durationMins))
                                sessionsArray.pushMap(sessionMap)
                            }
                        }
                    }
                }
            }

            promise.resolve(sessionsArray)
        } catch (e: Exception) {
            promise.reject("USAGE_QUERY_ERROR", e.message)
        }
    }

    private fun hasUsageStatsPermission(): Boolean {
        val appOps = reactApplicationContext.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                reactApplicationContext.packageName
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                reactApplicationContext.packageName
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    private fun hasOverlayPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(reactApplicationContext)
        } else true
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        val expectedService = "${reactApplicationContext.packageName}/"
        val enabledServices = Settings.Secure.getString(
            reactApplicationContext.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false
        return enabledServices.contains(expectedService, ignoreCase = true)
    }

    private fun isBatteryOptimizationIgnored(): Boolean {
        val pm = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(reactApplicationContext.packageName)
        } else true
    }

    private fun isDeviceAdminActive(): Boolean {
        val dpm = reactApplicationContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val adminComponent = ComponentName(reactApplicationContext, MyDeviceAdminReceiver::class.java)
        return dpm.isAdminActive(adminComponent)
    }
}