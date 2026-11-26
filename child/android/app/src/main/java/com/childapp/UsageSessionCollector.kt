package com.childapp

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/**
 * Shared native collector for UsageStats sessions and installed apps,
 * used by both InstalledAppsModule (RN bridge) and MonitorForegroundService (headless BG sync).
 */
object UsageSessionCollector {

    fun hasUsageStatsPermission(context: Context): Boolean {
        return try {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    fun collectTodayUsageSessionsJson(context: Context): JSONArray {
        val sessionsArray = JSONArray()
        if (!hasUsageStatsPermission(context)) return sessionsArray

        try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val cal = Calendar.getInstance()
            val endTime = cal.timeInMillis
            cal.set(Calendar.HOUR_OF_DAY, 0)
            cal.set(Calendar.MINUTE, 0)
            cal.set(Calendar.SECOND, 0)
            cal.set(Calendar.MILLISECOND, 0)
            val startTime = cal.timeInMillis

            val events = usm.queryEvents(startTime, endTime)
            val event = UsageEvents.Event()
            val activeStartMap = mutableMapOf<String, Long>()
            val usageMinutesByPkg = mutableMapOf<String, Int>()

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    activeStartMap[pkg] = event.timeStamp
                } else if (
                    event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                    event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
                ) {
                    val started = activeStartMap.remove(pkg)
                    if (started != null && event.timeStamp > started) {
                        val durMs = event.timeStamp - started
                        if (durMs >= 15_000L) {
                            val mins = Math.max(1, Math.round(durMs / 60_000f))
                            usageMinutesByPkg[pkg] = (usageMinutesByPkg[pkg] ?: 0) + mins

                            val obj = JSONObject().apply {
                                put("packageName", pkg)
                                put("startTime", started.toDouble())
                                put("endTime", event.timeStamp.toDouble())
                                put("durationMinutes", mins)
                            }
                            sessionsArray.put(obj)
                        }
                    }
                }
            }

            val usageJson = JSONObject()
            for ((pkg, mins) in usageMinutesByPkg) {
                usageJson.put(pkg, mins)
            }
            PolicyStore.updateTodayUsageJson(context, usageJson.toString())
        } catch (_: Exception) {
        }
        return sessionsArray
    }

    fun collectInstalledAppsPayload(context: Context): JSONArray {
        val result = JSONArray()
        try {
            val pm = context.packageManager
            val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val launchableSet = pm.queryIntentActivities(launchIntent, 0)
                .mapNotNull { it.activityInfo?.packageName }
                .toSet()

            val installed = pm.getInstalledApplications(PackageManager.GET_META_DATA)
            for (appInfo in installed) {
                val pkg = appInfo.packageName ?: continue
                if (pkg == context.packageName) continue

                val isRawSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                    (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                val isLaunchable = launchableSet.contains(pkg)
                if (isRawSystem && !isLaunchable) continue

                val label = try {
                    pm.getApplicationLabel(appInfo).toString()
                } catch (_: Exception) {
                    pkg
                }
                val isCrashSafe = CrashSafeAppFilter.isCrashSafeApp(context, pkg)

                val item = JSONObject().apply {
                    put("packageName", pkg)
                    put("appName", label)
                    put("isSystemApp", isRawSystem || isCrashSafe)
                }
                result.put(item)
            }
        } catch (_: Exception) {
        }
        return result
    }
}
