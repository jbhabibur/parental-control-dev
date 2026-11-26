package com.childapp

import android.Manifest
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Process
import android.provider.Settings
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.Calendar
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class InstalledAppsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val ioExecutor = Executors.newSingleThreadExecutor()

    // High-speed in-memory caches so repeated calls to getInstalledApps finish in <10ms
    private val iconBase64Cache = ConcurrentHashMap<String, String>()
    private val appLabelCache = ConcurrentHashMap<String, String>()

    override fun getName(): String = "InstalledAppsModule"

    private fun drawableToBase64(drawable: Drawable): String {
        val targetSize = 64
        val bitmap: Bitmap = if (drawable is BitmapDrawable && drawable.bitmap != null) {
            Bitmap.createScaledBitmap(drawable.bitmap, targetSize, targetSize, true)
        } else {
            val bmp = Bitmap.createBitmap(targetSize, targetSize, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            drawable.setBounds(0, 0, canvas.width, canvas.height)
            drawable.draw(canvas)
            bmp
        }
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 70, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun isAccessibilitySettingEnabled(): Boolean {
        val expectedFull = ComponentName(
            reactContext,
            AppBlockerAccessibilityService::class.java
        ).flattenToString()

        val expectedShort = ComponentName(
            reactContext,
            AppBlockerAccessibilityService::class.java
        ).flattenToShortString()

        val enabledServices = Settings.Secure.getString(
            reactContext.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false

        return enabledServices.split(':').any { service ->
            service.equals(expectedFull, ignoreCase = true) ||
                service.equals(expectedShort, ignoreCase = true) ||
                service.endsWith("/${AppBlockerAccessibilityService::class.java.name}", ignoreCase = true) ||
                service.endsWith("/.${AppBlockerAccessibilityService::class.java.simpleName}", ignoreCase = true)
        }
    }

    /**
     * Self-heals AccessibilityService binding if MIUI/HyperOS unbound it (Crashed services)
     * and WRITE_SECURE_SETTINGS was granted via ADB.
     */
    private fun trySelfHealAccessibilityBinding(): Boolean {
        if (AppBlockerAccessibilityService.instance != null) return true
        val hasWriteSecure = reactContext.checkCallingOrSelfPermission(
            Manifest.permission.WRITE_SECURE_SETTINGS
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasWriteSecure) return false

        return try {
            val cr = reactContext.contentResolver
            val target = ComponentName(
                reactContext,
                AppBlockerAccessibilityService::class.java
            ).flattenToString()

            // Force Android AccessibilityManager to clear the "Crashed services" entry and re-bind
            Settings.Secure.putString(
                cr,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                "com.android.settings/com.android.settings.accessibility.accessibilitymenu.AccessibilityMenuService"
            )
            Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 0)
            Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, target)
            Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun isAccessibilityLiveAndBound(): Boolean {
        if (AppBlockerAccessibilityService.instance != null) return true
        if (trySelfHealAccessibilityBinding()) {
            // Give the main thread a brief moment if self-heal just triggered
            return isAccessibilitySettingEnabled()
        }
        return false
    }

    private fun hasUsageStatsPermission(): Boolean {
        return try {
            val appOps = reactContext.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                reactContext.packageName
            )
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    private fun isPackageBlockedByCachedRules(packageName: String): Boolean {
        if (CrashSafeAppFilter.isCrashSafeApp(reactContext, packageName)) {
            return false
        }

        PolicyStore.ensureInitialized(reactContext)
        if (!PolicyStore.hasServerPolicy) {
            return true
        }

        if (PolicyStore.alwaysAllowedPackages.contains(packageName)) {
            return false
        }

        if (PolicyStore.isDeviceLocked) {
            return true
        }

        if (PolicyStore.isTemporarilyUnlockedNow(packageName)) {
            return false
        }

        if (PolicyStore.blockedPackages.contains(packageName)) {
            return true
        }

        if (PolicyStore.allowedPackages.contains(packageName)) {
            return false
        }

        return true
    }

    @ReactMethod
    fun getInstalledApps(includeSystemApps: Boolean = true, promise: Promise) {
        ioExecutor.execute {
            try {
                MonitorForegroundService.startIfNeeded(reactContext)
                trySelfHealAccessibilityBinding()
                PolicyStore.ensureInitialized(reactContext)

                val pm: PackageManager = reactContext.packageManager
                val packages: List<ApplicationInfo> =
                    pm.getInstalledApplications(0)
                val appsArray: WritableArray = Arguments.createArray()

                // Identify launchable apps so we only decode bitmap icons for real user/system apps
                // and skip slow MIUI IconCustomizer calls on 300+ headless internal OS overlays
                val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                val launchablePackages = pm.queryIntentActivities(launchIntent, 0)
                    .mapNotNull { it.activityInfo?.packageName }
                    .toSet()

                val alwaysAllowedSet = PolicyStore.alwaysAllowedPackages

                for (appInfo in packages) {
                    val packageName = appInfo.packageName
                    if (packageName == reactContext.packageName) continue

                    val isRawSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                        (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                    val isLaunchable = launchablePackages.contains(packageName)

                    // Skip headless internal Android OS overlays/daemons that have no launcher icon
                    if (isRawSystem && !isLaunchable) continue

                    val isCrashSafe = CrashSafeAppFilter.isCrashSafeApp(reactContext, packageName)
                    if (!includeSystemApps && isCrashSafe) continue

                    val isAlwaysAllowed = !isCrashSafe && alwaysAllowedSet.contains(packageName)
                    val isBlocked = isPackageBlockedByCachedRules(packageName)

                    val appName = appLabelCache.getOrPut(packageName) {
                        val rawLabel = try {
                            pm.getApplicationLabel(appInfo).toString().trim()
                        } catch (_: Exception) {
                            packageName
                        }
                        if (rawLabel.isNotEmpty()) rawLabel else packageName
                    }

                    val appMap: WritableMap = Arguments.createMap()
                    appMap.putString("appName", appName)
                    appMap.putString("packageName", packageName)
                    // Only crash-safe essential OS packages are marked isSystemApp=true so all other
                    // pre-installed apps (Chrome, YouTube, Gallery, Play Store, etc.) are manageable by Parent
                    appMap.putBoolean("isSystemApp", isCrashSafe)
                    appMap.putBoolean("isCrashSafe", isCrashSafe)
                    appMap.putBoolean("isAlwaysAllowed", isAlwaysAllowed)
                    appMap.putBoolean("isBlocked", isBlocked)

                    val cachedIcon = iconBase64Cache[packageName]
                    if (cachedIcon != null) {
                        appMap.putString("iconBase64", cachedIcon)
                    } else {
                        try {
                            val encoded = drawableToBase64(pm.getApplicationIcon(appInfo))
                            iconBase64Cache[packageName] = encoded
                            appMap.putString("iconBase64", encoded)
                        } catch (_: Exception) {
                            appMap.putNull("iconBase64")
                        }
                    }

                    appsArray.pushMap(appMap)
                }

                promise.resolve(appsArray)
            } catch (e: Exception) {
                promise.reject("GET_APPS_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun syncPolicyCache(policyMap: ReadableMap, promise: Promise) {
        try {
            val alwaysAllowedSet = mutableSetOf<String>()
            if (policyMap.hasKey("alwaysAllowedPackages") && !policyMap.isNull("alwaysAllowedPackages")) {
                val arr: ReadableArray? = policyMap.getArray("alwaysAllowedPackages")
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        arr.getString(i)?.takeIf { it.isNotBlank() }?.let { alwaysAllowedSet.add(it) }
                    }
                }
            }

            val blockedSet = mutableSetOf<String>()
            if (policyMap.hasKey("blockedPackages") && !policyMap.isNull("blockedPackages")) {
                val arr: ReadableArray? = policyMap.getArray("blockedPackages")
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        val pkg = arr.getString(i)
                        if (!pkg.isNullOrBlank() && !alwaysAllowedSet.contains(pkg)) {
                            blockedSet.add(pkg)
                        }
                    }
                }
            }

            val allowedSet = mutableSetOf<String>()
            if (policyMap.hasKey("allowedPackages") && !policyMap.isNull("allowedPackages")) {
                val arr: ReadableArray? = policyMap.getArray("allowedPackages")
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        val pkg = arr.getString(i)
                        if (!pkg.isNullOrBlank() && !blockedSet.contains(pkg)) {
                            allowedSet.add(pkg)
                        }
                    }
                }
            }
            allowedSet.addAll(alwaysAllowedSet)

            val isLocked = if (policyMap.hasKey("isLocked") && !policyMap.isNull("isLocked")) {
                policyMap.getBoolean("isLocked")
            } else {
                false
            }

            val allowAppInstall = if (policyMap.hasKey("allowAppInstall") && !policyMap.isNull("allowAppInstall")) {
                policyMap.getBoolean("allowAppInstall")
            } else {
                false
            }

            val allowUninstall = if (policyMap.hasKey("allowUninstall") && !policyMap.isNull("allowUninstall")) {
                policyMap.getBoolean("allowUninstall")
            } else {
                false
            }

            val rulesJson = if (policyMap.hasKey("appLimitRulesJson") && !policyMap.isNull("appLimitRulesJson")) {
                policyMap.getString("appLimitRulesJson") ?: "[]"
            } else {
                "[]"
            }

            val tempUnlocksJson = if (policyMap.hasKey("temporaryUnlocksJson") && !policyMap.isNull("temporaryUnlocksJson")) {
                policyMap.getString("temporaryUnlocksJson") ?: "{}"
            } else {
                "{}"
            }

            val pendingSet: MutableSet<String>? = if (
                policyMap.hasKey("pendingRequestPackages") && !policyMap.isNull("pendingRequestPackages")
            ) {
                val set = mutableSetOf<String>()
                val arr = policyMap.getArray("pendingRequestPackages")
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        arr.getString(i)?.takeIf { it.isNotBlank() }?.let { set.add(it) }
                    }
                }
                set
            } else {
                null
            }

            val rejectedSet: MutableSet<String>? = if (
                policyMap.hasKey("rejectedRequestPackages") && !policyMap.isNull("rejectedRequestPackages")
            ) {
                val set = mutableSetOf<String>()
                val arr = policyMap.getArray("rejectedRequestPackages")
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        arr.getString(i)?.takeIf { it.isNotBlank() }?.let { set.add(it) }
                    }
                }
                set
            } else {
                null
            }

            val serverBaseUrl = if (policyMap.hasKey("serverBaseUrl") && !policyMap.isNull("serverBaseUrl")) {
                policyMap.getString("serverBaseUrl") ?: ""
            } else {
                ""
            }
            val childDeviceId = if (policyMap.hasKey("childDeviceId") && !policyMap.isNull("childDeviceId")) {
                policyMap.getString("childDeviceId") ?: ""
            } else {
                ""
            }
            val hardwareId = if (policyMap.hasKey("hardwareId") && !policyMap.isNull("hardwareId")) {
                policyMap.getString("hardwareId") ?: ""
            } else {
                ""
            }
            val sessionToken = if (policyMap.hasKey("sessionToken") && !policyMap.isNull("sessionToken")) {
                policyMap.getString("sessionToken") ?: ""
            } else {
                ""
            }

            if (serverBaseUrl.isNotBlank() || childDeviceId.isNotBlank() || hardwareId.isNotBlank() || sessionToken.isNotBlank()) {
                PolicyStore.saveDeviceCredentials(
                    context = reactContext,
                    baseUrl = serverBaseUrl,
                    deviceId = childDeviceId,
                    hwId = hardwareId,
                    token = sessionToken
                )
            }

            PolicyStore.updatePolicy(
                context = reactContext,
                isLocked = isLocked,
                allowInstall = allowAppInstall,
                allowUninst = allowUninstall,
                alwaysAllowed = alwaysAllowedSet,
                blocked = blockedSet,
                allowed = allowedSet,
                rulesJson = rulesJson,
                tempUnlocksJson = tempUnlocksJson,
                pendingReqs = pendingSet,
                rejectedReqs = rejectedSet
            )

            if (policyMap.hasKey("decisionPackageName") && !policyMap.isNull("decisionPackageName")) {
                val decPkg = policyMap.getString("decisionPackageName") ?: ""
                val decStatus = if (policyMap.hasKey("decisionStatus") && !policyMap.isNull("decisionStatus")) {
                    policyMap.getString("decisionStatus") ?: ""
                } else {
                    ""
                }
                val decType = if (policyMap.hasKey("decisionApprovalType") && !policyMap.isNull("decisionApprovalType")) {
                    policyMap.getString("decisionApprovalType")
                } else {
                    null
                }
                val decMins = if (policyMap.hasKey("decisionDurationMinutes") && !policyMap.isNull("decisionDurationMinutes")) {
                    policyMap.getInt("decisionDurationMinutes")
                } else {
                    15
                }
                if (decPkg.isNotBlank() && decStatus.isNotBlank()) {
                    AppBlockerAccessibilityService.instance?.onParentDecisionReceived(
                        decPkg,
                        decStatus,
                        decType,
                        decMins
                    )
                }
            }

            trySelfHealAccessibilityBinding()
            AppBlockerAccessibilityService.instance?.reevaluateActiveForegroundApp()

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SYNC_CACHE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun getCachedPolicy(promise: Promise) {
        try {
            PolicyStore.ensureInitialized(reactContext)
            if (!PolicyStore.hasServerPolicy) {
                promise.resolve(null)
                return
            }

            val alwaysArr = Arguments.createArray()
            PolicyStore.alwaysAllowedPackages.forEach {
                alwaysArr.pushString(it)
            }

            val blockedArr = Arguments.createArray()
            PolicyStore.blockedPackages.forEach {
                blockedArr.pushString(it)
            }

            val allowedArr = Arguments.createArray()
            PolicyStore.allowedPackages.forEach {
                allowedArr.pushString(it)
            }

            val tempUnlocksObj = JSONObject()
            for ((pkg, untilMs) in PolicyStore.temporaryUnlocks) {
                if (untilMs > System.currentTimeMillis()) {
                    tempUnlocksObj.put(pkg, untilMs)
                }
            }

            val map = Arguments.createMap().apply {
                putBoolean("isLocked", PolicyStore.isDeviceLocked)
                putBoolean("allowAppInstall", PolicyStore.allowAppInstall)
                putBoolean("allowUninstall", PolicyStore.allowUninstall)
                putArray("alwaysAllowedPackages", alwaysArr)
                putArray("blockedPackages", blockedArr)
                putArray("allowedPackages", allowedArr)
                putString("appLimitRulesJson", PolicyStore.appLimitRulesJson)
                putString("temporaryUnlocksJson", tempUnlocksObj.toString())
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("GET_CACHED_POLICY_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun getTodayUsageSessions(promise: Promise) {
        ioExecutor.execute {
            try {
                if (!hasUsageStatsPermission()) {
                    promise.resolve(Arguments.createArray())
                    return@execute
                }

                val usm = reactContext.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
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
                val sessionsArray = Arguments.createArray()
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

                                val sMap = Arguments.createMap().apply {
                                    putString("packageName", pkg)
                                    putDouble("startTime", started.toDouble())
                                    putDouble("endTime", event.timeStamp.toDouble())
                                    putInt("durationMinutes", mins)
                                }
                                sessionsArray.pushMap(sMap)
                            }
                        }
                    }
                }

                val usageJson = JSONObject()
                for ((pkg, mins) in usageMinutesByPkg) {
                    usageJson.put(pkg, mins)
                }
                PolicyStore.updateTodayUsageJson(reactContext, usageJson.toString())

                promise.resolve(sessionsArray)
            } catch (_: Exception) {
                promise.resolve(Arguments.createArray())
            }
        }
    }

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        try {
            MonitorForegroundService.startIfNeeded(reactContext)
            val settingOn = isAccessibilitySettingEnabled()
            val liveBound = isAccessibilityLiveAndBound()

            val map = Arguments.createMap().apply {
                putBoolean("canDrawOverlays", Settings.canDrawOverlays(reactContext))
                putBoolean("canAccessibility", liveBound)
                putBoolean("isAccessibilityCrashed", settingOn && !liveBound)
                putBoolean("canUsageStats", hasUsageStatsPermission())
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("CHECK_PERMS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun openOverlaySettings() {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${reactContext.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(intent)
        } catch (_: Exception) {
            val fallback = Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        }
    }

    @ReactMethod
    fun openAccessibilitySettings() {
        try {
            if (trySelfHealAccessibilityBinding() && AppBlockerAccessibilityService.instance != null) {
                return
            }
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(intent)
        } catch (_: Exception) {
            val fallback = Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        }
    }

    @ReactMethod
    fun openUsageAccessSettings() {
        try {
            val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(intent)
        } catch (_: Exception) {
            val fallback = Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        }
    }
}
