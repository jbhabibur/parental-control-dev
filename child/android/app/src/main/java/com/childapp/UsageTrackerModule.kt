package com.childapp

import android.accessibilityservice.AccessibilityServiceInfo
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
import android.util.Log
import android.view.accessibility.AccessibilityManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class UsageTrackerModule(
    reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "UsageTrackerModule"

    // ------------------------------------------------
    // 1. CHECK PERMISSIONS
    // ------------------------------------------------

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

    // ------------------------------------------------
    // 2. OPEN PERMISSION SETTINGS
    // ------------------------------------------------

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
        } catch (_: Exception) {
            val fallbackIntent = Intent(Settings.ACTION_SECURITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallbackIntent)
        }
    }

    // ------------------------------------------------
    // 3. UPDATE ALWAYS-ALLOWED APPS (ADD OR REMOVE; NEVER BLOCKED)
    // ------------------------------------------------

    @ReactMethod
    fun updateAlwaysAllowedPackages(packages: ReadableArray) {
        try {
            val alwaysAllowedPackages = mutableSetOf<String>()
            for (i in 0 until packages.size()) {
                val packageName = packages.getString(i)
                if (!packageName.isNullOrBlank()) {
                    alwaysAllowedPackages.add(packageName)
                }
            }

            val prefs = reactApplicationContext.getSharedPreferences(
                "ParentalControlRules",
                Context.MODE_PRIVATE
            )

            // Ensure any app in AlwaysAllowed is removed from blockedPackages
            val existingBlocked = prefs.getStringSet("blockedPackages", emptySet())?.toMutableSet()
                ?: mutableSetOf()
            existingBlocked.removeAll(alwaysAllowedPackages)

            prefs.edit()
                .putStringSet("alwaysAllowedPackages", alwaysAllowedPackages)
                .putStringSet("blockedPackages", existingBlocked)
                .putBoolean("rulesInitialized", true)
                .apply()

            Log.d("AppBlocker", "Parent always-allowed packages updated: $alwaysAllowedPackages")
        } catch (e: Exception) {
            Log.e("AppBlocker", "Failed to update always allowed packages", e)
        }
    }

    @ReactMethod
    fun updateAllowedPackages(packages: ReadableArray) {
        updateAlwaysAllowedPackages(packages)
    }

    // ------------------------------------------------
    // 3B. BLOCKED PACKAGE LIST (CANNOT BLOCK APPS IN ALWAYS_ALLOWED)
    // ------------------------------------------------

    @ReactMethod
    fun updateBlockedPackages(packages: ReadableArray) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences(
                "ParentalControlRules",
                Context.MODE_PRIVATE
            )
            val alwaysAllowed = prefs.getStringSet("alwaysAllowedPackages", emptySet())
                ?: emptySet()

            val nextBlocked = mutableSetOf<String>()
            for (i in 0 until packages.size()) {
                packages.getString(i)?.let { pkg ->
                    if (pkg.isNotBlank() && !alwaysAllowed.contains(pkg)) {
                        nextBlocked.add(pkg)
                    }
                }
            }

            prefs.edit()
                .putStringSet("blockedPackages", nextBlocked)
                .putBoolean("rulesInitialized", true)
                .apply()

            Log.d("AppBlocker", "Blocked packages updated: $nextBlocked")
        } catch (e: Exception) {
            Log.e("AppBlocker", "Failed to update blocked packages", e)
        }
    }

    // ------------------------------------------------
    // 3C. GLOBAL DEVICE LOCK
    // ------------------------------------------------

    @ReactMethod
    fun setDeviceLocked(locked: Boolean) {
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        prefs.edit()
            .putBoolean("isDeviceLocked", locked)
            .apply()

        Log.d("AppBlocker", "Global device lock setting: $locked")
    }

    // ------------------------------------------------
    // 3D. BACKEND CONFIG
    // ------------------------------------------------

    @ReactMethod
    fun setBackendConfig(
        baseUrl: String,
        hardwareId: String,
        childDeviceId: String?
    ) {
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        val isFirstInit = !prefs.getBoolean("rulesInitialized", false)

        prefs.edit()
            .putString("apiBaseUrl", baseUrl)
            .putString("hardwareId", hardwareId)
            .putString("childDeviceId", childDeviceId ?: "")
            .apply {
                if (isFirstInit) {
                    putStringSet("alwaysAllowedPackages", emptySet())
                    putBoolean("rulesInitialized", true)
                }
            }
            .apply()
    }

    // ------------------------------------------------
    // 3E. INSTALL & UNINSTALL PERMISSIONS
    // ------------------------------------------------

    @ReactMethod
    fun setAllowAppInstall(allow: Boolean) {
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        prefs.edit()
            .putBoolean("allowAppInstall", allow)
            .apply()
    }

    @ReactMethod
    fun setAllowUninstall(allow: Boolean) {
        val prefs = reactApplicationContext.getSharedPreferences(
            "ParentalControlRules",
            Context.MODE_PRIVATE
        )
        prefs.edit()
            .putBoolean("allowUninstall", allow)
            .apply()

        if (allow) {
            try {
                val dpm = reactApplicationContext
                    .getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                val adminComponent = ComponentName(
                    reactApplicationContext,
                    MyDeviceAdminReceiver::class.java
                )
                if (dpm.isAdminActive(adminComponent)) {
                    dpm.removeActiveAdmin(adminComponent)
                }
            } catch (e: Exception) {
                Log.e("AppBlocker", "Failed to remove device admin", e)
            }
        }
    }

    @ReactMethod
    fun setInstallBlockingEnabled(enabled: Boolean) {
        setAllowAppInstall(!enabled)
    }

    // ------------------------------------------------
    // 3H. PENDING BLOCK DATA
    // ------------------------------------------------

    @ReactMethod
    fun getPendingBlockData(promise: Promise) {
        val pkg = MainActivity.pendingBlockedPackage
        val reason = MainActivity.pendingBlockReason
        val appName = MainActivity.pendingBlockedAppName

        if (!pkg.isNullOrEmpty() && !reason.isNullOrEmpty()) {
            val map = Arguments.createMap().apply {
                putString("blockedPackage", pkg)
                putString("blockedAppName", appName ?: pkg)
                putString("blockReason", reason)
            }
            MainActivity.clearPendingBlockData()
            promise.resolve(map)
        } else {
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun clearPendingBlockData() {
        MainActivity.clearPendingBlockData()
    }

    // ------------------------------------------------
    // 4. TODAY USAGE SESSIONS
    // ------------------------------------------------

    @ReactMethod
    fun getTodayUsageSessions(promise: Promise) {
        try {
            if (!hasUsageStatsPermission()) {
                promise.resolve(Arguments.createArray())
                return
            }

            val usageStatsManager = reactApplicationContext.getSystemService(
                Context.USAGE_STATS_SERVICE
            ) as UsageStatsManager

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

            val isoFormat = SimpleDateFormat(
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                Locale.US
            ).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (pkg == reactApplicationContext.packageName) {
                    continue
                }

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
                                val sessionMap = Arguments.createMap().apply {
                                    putString("packageName", pkg)
                                    putString("startTime", isoFormat.format(Date(startedAt)))
                                    putString("endTime", isoFormat.format(Date(event.timeStamp)))
                                    putInt("durationMinutes", maxOf(1, durationMins))
                                }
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

    // ------------------------------------------------
    // PERMISSION HELPERS
    // ------------------------------------------------

    private fun hasUsageStatsPermission(): Boolean {
        val appOps = reactApplicationContext.getSystemService(
            Context.APP_OPS_SERVICE
        ) as AppOpsManager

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
        } else {
            true
        }
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        val am = reactApplicationContext.getSystemService(
            Context.ACCESSIBILITY_SERVICE
        ) as? AccessibilityManager
        val enabledServices = am?.getEnabledAccessibilityServiceList(
            AccessibilityServiceInfo.FEEDBACK_ALL_MASK
        )
        if (enabledServices?.any {
                it.resolveInfo?.serviceInfo?.packageName == reactApplicationContext.packageName
            } == true
        ) {
            return true
        }

        val expectedPrefix = "${reactApplicationContext.packageName}/"
        val settingValue = Settings.Secure.getString(
            reactApplicationContext.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false

        return settingValue.contains(expectedPrefix, ignoreCase = true)
    }

    private fun isBatteryOptimizationIgnored(): Boolean {
        val pm = reactApplicationContext.getSystemService(
            Context.POWER_SERVICE
        ) as PowerManager

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(reactApplicationContext.packageName)
        } else {
            true
        }
    }

    private fun isDeviceAdminActive(): Boolean {
        val dpm = reactApplicationContext.getSystemService(
            Context.DEVICE_POLICY_SERVICE
        ) as DevicePolicyManager

        val adminComponent = ComponentName(
            reactApplicationContext,
            MyDeviceAdminReceiver::class.java
        )

        return dpm.isAdminActive(adminComponent)
    }
}