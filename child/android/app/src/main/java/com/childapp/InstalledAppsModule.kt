package com.childapp

import android.Manifest
import android.app.Activity
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.admin.DevicePolicyManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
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

    companion object {
        private const val VPN_REQUEST_CODE = 9104
    }

    private var pendingVpnPromise: Promise? = null

    init {
        reactContext.addActivityEventListener(object : BaseActivityEventListener() {
            override fun onActivityResult(
                activity: Activity,
                requestCode: Int,
                resultCode: Int,
                data: Intent?
            ) {
                if (requestCode == VPN_REQUEST_CODE) {
                    val granted = resultCode == Activity.RESULT_OK || VpnService.prepare(reactContext) == null
                    pendingVpnPromise?.resolve(granted)
                    pendingVpnPromise = null
                }
            }
        })
    }

    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val iconBase64Cache = ConcurrentHashMap<String, String>()
    private val appLabelCache = ConcurrentHashMap<String, String>()

    override fun getName(): String = "InstalledAppsModule"

    private val unbindReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == "com.childapp.ACTION_DEVICE_UNBOUND") {
                try {
                    reactContext
                        .getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("childDeviceUnbound", null)
                } catch (_: Exception) {
                }
            }
        }
    }

    override fun initialize() {
        super.initialize()
        try {
            val filter = IntentFilter("com.childapp.ACTION_DEVICE_UNBOUND")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                reactContext.registerReceiver(unbindReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                reactContext.registerReceiver(unbindReceiver, filter)
            }
        } catch (_: Exception) {
        }
    }

    override fun invalidate() {
        try {
            reactContext.unregisterReceiver(unbindReceiver)
        } catch (_: Exception) {
        }
        super.invalidate()
    }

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

            if (!isAccessibilitySettingEnabled()) {
                val existing = Settings.Secure.getString(
                    cr,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                ) ?: ""
                val nextServices = if (existing.isBlank()) target else "$existing:$target"
                Settings.Secure.putString(
                    cr,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                    nextServices
                )
            }
            Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun isAccessibilityLiveAndBound(): Boolean {
        if (AppBlockerAccessibilityService.instance != null) return true
        if (trySelfHealAccessibilityBinding()) {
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
                PolicyStore.checkAndExpireLocalUninstallUnlocks(reactContext)
                PolicyStore.enforceUninstallProtection(reactContext)

                val pm: PackageManager = reactContext.packageManager
                val packages: List<ApplicationInfo> = pm.getInstalledApplications(0)
                val appsArray: WritableArray = Arguments.createArray()

                val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                val launchablePackages = pm.queryIntentActivities(launchIntent, 0)
                    .mapNotNull { it.activityInfo?.packageName }
                    .toSet()

                val alwaysAllowedSet = PolicyStore.alwaysAllowedPackages
                val uninstallUnlocksMap = PolicyStore.uninstallUnlocks
                val uninstallStatusesMap = PolicyStore.uninstallRequestStatusByPkg

                for (appInfo in packages) {
                    val packageName = appInfo.packageName
                    if (packageName == reactContext.packageName) continue

                    val isRawSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                        (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                    val isLaunchable = launchablePackages.contains(packageName)

                    if (isRawSystem && !isLaunchable) continue

                    val isCrashSafe = CrashSafeAppFilter.isCrashSafeApp(reactContext, packageName)
                    if (!includeSystemApps && isCrashSafe) continue

                    val isAlwaysAllowed = !isCrashSafe && alwaysAllowedSet.contains(packageName)
                    val isBlocked = isPackageBlockedByCachedRules(packageName)
                    val isUninstallUnlocked = !isCrashSafe && PolicyStore.isUninstallUnlockedNow(packageName)
                    val isUninstallProtected = !isCrashSafe && PolicyStore.shouldPackageBeUninstallBlocked(packageName)
                    val uninstallUnlockUntilMs = uninstallUnlocksMap[packageName] ?: 0L
                    val uninstallRequestStatus = uninstallStatusesMap[packageName] ?: ""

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
                    appMap.putBoolean("isSystemApp", isCrashSafe)
                    appMap.putBoolean("isCrashSafe", isCrashSafe)
                    appMap.putBoolean("isAlwaysAllowed", isAlwaysAllowed)
                    appMap.putBoolean("isBlocked", isBlocked)
                    appMap.putBoolean("isUninstallProtected", isUninstallProtected)
                    appMap.putBoolean("isUninstallUnlocked", isUninstallUnlocked)
                    appMap.putDouble("uninstallUnlockUntilMs", uninstallUnlockUntilMs.toDouble())
                    if (uninstallRequestStatus.isNotBlank()) {
                        appMap.putString("uninstallRequestStatus", uninstallRequestStatus)
                    } else {
                        appMap.putNull("uninstallRequestStatus")
                    }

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

    /**
     * Launches Android's official system uninstall UI ONLY for an approved package
     * (or when uninstallMode == "ALLOW_ALL").
     */
    @ReactMethod
    fun requestSystemUninstall(packageName: String, promise: Promise) {
        try {
            PolicyStore.ensureInitialized(reactContext)
            PolicyStore.checkAndExpireLocalUninstallUnlocks(reactContext)

            if (packageName.isBlank() || packageName == reactContext.packageName) {
                promise.reject("UNINSTALL_FORBIDDEN", "This application cannot be uninstalled.")
                return
            }

            if (CrashSafeAppFilter.isCrashSafeApp(reactContext, packageName)) {
                promise.reject("UNINSTALL_FORBIDDEN", "Core system apps cannot be uninstalled.")
                return
            }

            if (!PolicyStore.isUninstallUnlockedNow(packageName)) {
                promise.reject(
                    "UNINSTALL_NOT_APPROVED",
                    "Parent approval is required before uninstalling this application."
                )
                return
            }

            // Ensure DevicePolicyManager temporarily lifts setUninstallBlocked ONLY for this specific package
            try {
                val dpm = reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                if (dpm.isDeviceOwnerApp(reactContext.packageName)) {
                    val admin = ChildDeviceAdminReceiver.getComponentName(reactContext)
                    dpm.setUninstallBlocked(admin, packageName, false)
                }
            } catch (_: Exception) {
            }

            val deleteIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(deleteIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("UNINSTALL_INTENT_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun openPlayStoreDetails(packageName: String, promise: Promise) {
        try {
            val cleanPkg = packageName.trim()
            try {
                val playIntent = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$cleanPkg")).apply {
                    setPackage("com.android.vending")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(playIntent)
                promise.resolve(true)
                return
            } catch (_: Exception) {
            }
            val webIntent = Intent(
                Intent.ACTION_VIEW,
                Uri.parse("https://play.google.com/store/apps/details?id=$cleanPkg")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(webIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("PLAY_STORE_INTENT_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun verifyPackageInstalled(packageName: String, promise: Promise) {
        try {
            val isInstalled = try {
                reactContext.packageManager.getPackageInfo(packageName, 0)
                true
            } catch (_: PackageManager.NameNotFoundException) {
                false
            }
            if (!isInstalled) {
                PolicyStore.onPackageVerifiedUninstalled(reactContext, packageName)
            } else {
                PolicyStore.enforceUninstallProtectionForSinglePackage(reactContext, packageName)
            }
            promise.resolve(isInstalled)
        } catch (e: Exception) {
            promise.reject("VERIFY_PKG_ERROR", e.message, e)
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

            val installMode = if (policyMap.hasKey("installMode") && !policyMap.isNull("installMode")) {
                val raw = policyMap.getString("installMode") ?: "BLOCK_ALL"
                if (raw == "ALLOW_ALL") "ALLOW_ALL" else "BLOCK_ALL"
            } else {
                "BLOCK_ALL"
            }

            val uninstallMode = if (policyMap.hasKey("uninstallMode") && !policyMap.isNull("uninstallMode")) {
                val raw = policyMap.getString("uninstallMode") ?: "BLOCK_ALL"
                if (raw == "ALLOW_ALL") "ALLOW_ALL" else "BLOCK_ALL"
            } else {
                "BLOCK_ALL"
            }

            val installUnlockUntilMs = if (policyMap.hasKey("installUnlockUntilMs") && !policyMap.isNull("installUnlockUntilMs")) {
                policyMap.getDouble("installUnlockUntilMs").toLong()
            } else {
                PolicyStore.installUnlockUntilMs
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

            val installUnlocksJson = if (policyMap.hasKey("installUnlocksJson") && !policyMap.isNull("installUnlocksJson")) {
                policyMap.getString("installUnlocksJson") ?: "{}"
            } else {
                "{}"
            }

            val uninstallUnlocksJson = if (policyMap.hasKey("uninstallUnlocksJson") && !policyMap.isNull("uninstallUnlocksJson")) {
                policyMap.getString("uninstallUnlocksJson") ?: "{}"
            } else {
                "{}"
            }

            val uninstallStatusesJson = if (policyMap.hasKey("uninstallRequestStatusJson") && !policyMap.isNull("uninstallRequestStatusJson")) {
                policyMap.getString("uninstallRequestStatusJson") ?: "{}"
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
                instMode = installMode,
                uninstMode = uninstallMode,
                instUnlockUntilMs = installUnlockUntilMs,
                alwaysAllowed = alwaysAllowedSet,
                blocked = blockedSet,
                allowed = allowedSet,
                rulesJson = rulesJson,
                tempUnlocksJson = tempUnlocksJson,
                instUnlocksJson = installUnlocksJson,
                uninstUnlocksJson = uninstallUnlocksJson,
                uninstStatusesJson = uninstallStatusesJson,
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
    fun applySafeBrowsingPolicy(policyJsonString: String, promise: Promise) {
        try {
            PolicyStore.ensureInitialized(reactContext)
            val data = JSONObject(policyJsonString)
            PolicyStore.applySafeBrowsingJson(reactContext, data)
            AppBlockerAccessibilityService.instance?.clearPowerDnsCacheAndReevaluate()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SAFE_BROWSING_SYNC_ERROR", e.message, e)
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
            PolicyStore.alwaysAllowedPackages.forEach { alwaysArr.pushString(it) }

            val blockedArr = Arguments.createArray()
            PolicyStore.blockedPackages.forEach { blockedArr.pushString(it) }

            val allowedArr = Arguments.createArray()
            PolicyStore.allowedPackages.forEach { allowedArr.pushString(it) }

            val tempUnlocksObj = JSONObject()
            for ((pkg, untilMs) in PolicyStore.temporaryUnlocks) {
                if (untilMs > System.currentTimeMillis()) {
                    tempUnlocksObj.put(pkg, untilMs)
                }
            }

            val uninstUnlocksObj = JSONObject()
            for ((pkg, untilMs) in PolicyStore.uninstallUnlocks) {
                if (untilMs > System.currentTimeMillis()) {
                    uninstUnlocksObj.put(pkg, untilMs)
                }
            }

            val uninstStatusObj = JSONObject()
            for ((pkg, st) in PolicyStore.uninstallRequestStatusByPkg) {
                uninstStatusObj.put(pkg, st)
            }

            val map = Arguments.createMap().apply {
                putBoolean("isLocked", PolicyStore.isDeviceLocked)
                putBoolean("allowAppInstall", PolicyStore.allowAppInstall)
                putBoolean("allowUninstall", PolicyStore.allowUninstall)
                putString("installMode", PolicyStore.installMode)
                putString("uninstallMode", PolicyStore.uninstallMode)
                putBoolean("isDeviceOwner", PolicyStore.isDeviceOwner(reactContext))
                putArray("alwaysAllowedPackages", alwaysArr)
                putArray("blockedPackages", blockedArr)
                putArray("allowedPackages", allowedArr)
                putString("appLimitRulesJson", PolicyStore.appLimitRulesJson)
                putString("temporaryUnlocksJson", tempUnlocksObj.toString())
                putString("uninstallUnlocksJson", uninstUnlocksObj.toString())
                putString("uninstallRequestStatusJson", uninstStatusObj.toString())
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
                val jsonArr = UsageSessionCollector.collectTodayUsageSessionsJson(reactContext)
                val sessionsArray = Arguments.createArray()
                for (i in 0 until jsonArr.length()) {
                    val obj = jsonArr.optJSONObject(i) ?: continue
                    val sMap = Arguments.createMap().apply {
                        putString("packageName", obj.optString("packageName"))
                        putDouble("startTime", obj.optDouble("startTime"))
                        putDouble("endTime", obj.optDouble("endTime"))
                        putInt("durationMinutes", obj.optInt("durationMinutes"))
                    }
                    sessionsArray.pushMap(sMap)
                }
                promise.resolve(sessionsArray)
            } catch (_: Exception) {
                promise.resolve(Arguments.createArray())
            }
        }
    }

    @ReactMethod
    fun getHistoricalUsageSessions(days: Int, promise: Promise) {
        ioExecutor.execute {
            try {
                val safeDays = if (days > 0) days else 30
                val jsonArr = UsageSessionCollector.collectHistoricalUsageSessionsJson(reactContext, safeDays)
                val sessionsArray = Arguments.createArray()
                for (i in 0 until jsonArr.length()) {
                    val obj = jsonArr.optJSONObject(i) ?: continue
                    val sMap = Arguments.createMap().apply {
                        putString("packageName", obj.optString("packageName"))
                        putDouble("startTime", obj.optDouble("startTime"))
                        putDouble("endTime", obj.optDouble("endTime"))
                        putInt("durationMinutes", obj.optInt("durationMinutes"))
                    }
                    sessionsArray.pushMap(sMap)
                }
                promise.resolve(sessionsArray)
            } catch (_: Exception) {
                promise.resolve(Arguments.createArray())
            }
        }
    }

    @ReactMethod
    fun startRemoteMedia(
        sessionId: String,
        deviceId: String,
        type: String,
        cameraFacing: String,
        promise: Promise
    ) {
        try {
            when (type) {
                "REMOTE_CAMERA" -> RemoteMediaService.startCamera(
                    reactContext,
                    sessionId,
                    deviceId,
                    cameraFacing.ifBlank { "BACK" }
                )
                "SCREEN_MIRRORING" -> RemoteMediaService.requestScreenMirroring(
                    reactContext,
                    sessionId,
                    deviceId
                )
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("START_REMOTE_MEDIA_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun switchRemoteCamera(sessionId: String, deviceId: String, cameraFacing: String, promise: Promise) {
        try {
            RemoteMediaService.switchCamera(reactContext, sessionId, deviceId, cameraFacing)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SWITCH_CAMERA_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun stopRemoteMedia(promise: Promise) {
        try {
            RemoteMediaService.stop(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STOP_REMOTE_MEDIA_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun syncCallsAndSmsNow(promise: Promise) {
        ioExecutor.execute {
            try {
                PolicyStore.ensureInitialized(reactContext)
                val baseUrl = PolicyStore.getServerBaseUrl(reactContext)
                val hwId = PolicyStore.hardwareId
                val devId = PolicyStore.childDeviceId
                if (hwId.isBlank() && devId.isBlank()) {
                    promise.resolve(false)
                    return@execute
                }
                val calls = UsageSessionCollector.collectRecentCallLogs(reactContext, 50)
                val sms = UsageSessionCollector.collectRecentSmsLogs(reactContext, 50)
                if (calls.length() > 0 || sms.length() > 0) {
                    val payload = org.json.JSONObject().apply {
                        if (hwId.isNotBlank()) put("hardwareId", hwId)
                        if (devId.isNotBlank()) put("childDeviceId", devId)
                        put("calls", calls)
                        put("sms", sms)
                    }
                    var conn: java.net.HttpURLConnection? = null
                    try {
                        conn = (java.net.URL("$baseUrl/content-safety/calls-sms/sync").openConnection() as java.net.HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 8000
                            readTimeout = 8000
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                        }
                        java.io.OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                            it.write(payload.toString())
                            it.flush()
                        }
                        conn.responseCode
                    } finally {
                        conn?.disconnect()
                    }
                }
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    private fun isBatteryOptimizationIgnored(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val pm = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                pm?.isIgnoringBatteryOptimizations(reactContext.packageName) == true
            } else {
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun canPostNotifications(): Boolean {
        return try {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            val enabled = nm?.areNotificationsEnabled() ?: true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                enabled && granted
            } else {
                enabled
            }
        } catch (_: Exception) {
            true
        }
    }

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        try {
            MonitorForegroundService.startIfNeeded(reactContext)
            val settingOn = isAccessibilitySettingEnabled()
            val liveBound = isAccessibilityLiveAndBound()
            val deviceOwner = PolicyStore.isDeviceOwner(reactContext)
            val deviceAdmin = PolicyStore.isDeviceAdminActive(reactContext)
            val batteryIgnored = isBatteryOptimizationIgnored()
            val notificationsAllowed = canPostNotifications()
            val canOverlay = Settings.canDrawOverlays(reactContext)
            val canUsage = hasUsageStatsPermission()
            val canCamera = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED
            val canLocation = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
            val canCallLog = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.READ_CALL_LOG
            ) == PackageManager.PERMISSION_GRANTED
            val canSms = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.READ_SMS
            ) == PackageManager.PERMISSION_GRANTED

            val grantedKeys = mutableListOf<String>()
            if (canOverlay) grantedKeys.add("overlay")
            if (liveBound) grantedKeys.add("accessibility")
            if (canUsage) grantedKeys.add("usageStats")
            if (batteryIgnored) grantedKeys.add("batteryOptimization")
            if (notificationsAllowed) grantedKeys.add("notifications")
            if (canCamera) grantedKeys.add("camera")
            if (canLocation) grantedKeys.add("location")
            if (canCallLog) grantedKeys.add("callLog")
            if (canSms) grantedKeys.add("sms")
            if (deviceAdmin) grantedKeys.add("deviceAdmin")
            if (grantedKeys.isNotEmpty()) {
                PolicyStore.recordGrantedPermissions(reactContext, grantedKeys)
            }

            val map = Arguments.createMap().apply {
                putBoolean("canDrawOverlays", canOverlay)
                putBoolean("canAccessibility", liveBound)
                putBoolean("isAccessibilityCrashed", settingOn && !liveBound)
                putBoolean("canUsageStats", canUsage)
                putBoolean("isDeviceOwner", deviceOwner)
                putBoolean("isDeviceAdmin", deviceAdmin)
                putBoolean("isBatteryOptimizationIgnored", batteryIgnored)
                putBoolean("canPostNotifications", notificationsAllowed)
                putBoolean("canCamera", canCamera)
                putBoolean("canLocation", canLocation)
                putBoolean("canCallLog", canCallLog)
                putBoolean("canSms", canSms)
                putBoolean("canVpn", VpnService.prepare(reactContext) == null)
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

    @ReactMethod
    fun requestVpnPermission(promise: Promise) {
        try {
            val prepareIntent = VpnService.prepare(reactContext)
            if (prepareIntent == null) {
                promise.resolve(true)
                return
            }
            val activity = reactContext.currentActivity
            if (activity != null) {
                pendingVpnPromise?.resolve(false)
                pendingVpnPromise = promise
                activity.startActivityForResult(prepareIntent, VPN_REQUEST_CODE)
            } else {
                prepareIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(prepareIntent)
                promise.resolve(false)
            }
        } catch (e: Exception) {
            promise.reject("VPN_PERMISSION_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun openBatteryOptimizationSettings() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:${reactContext.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(intent)
                return
            }
        } catch (_: Exception) {
        }
        try {
            val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        } catch (_: Exception) {
            val settings = Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(settings)
        }
    }

    @ReactMethod
    fun openOemAutoStartSettings(promise: Promise) {
        val oemIntents = listOf(
            // Xiaomi / Redmi / POCO (MIUI / HyperOS)
            Intent().setComponent(android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
            // Oppo / Realme (ColorOS / RealmeUI)
            Intent().setComponent(android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
            Intent().setComponent(android.content.ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity")),
            Intent().setComponent(android.content.ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
            // Vivo / iQOO (FuntouchOS)
            Intent().setComponent(android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
            Intent().setComponent(android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
            // Tecno / Infinix / itel (Transsion HiOS / XOS)
            Intent().setComponent(android.content.ComponentName("com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity")),
            // Samsung (OneUI Device Care)
            Intent().setComponent(android.content.ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity")),
            Intent().setComponent(android.content.ComponentName("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity")),
        )

        for (candidate in oemIntents) {
            try {
                candidate.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (reactContext.packageManager.resolveActivity(candidate, 0) != null) {
                    reactContext.startActivity(candidate)
                    promise.resolve(true)
                    return
                }
            } catch (_: Exception) {
            }
        }

        try {
            val detailsIntent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${reactContext.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(detailsIntent)
            promise.resolve(false)
        } catch (e: Exception) {
            promise.reject("OEM_AUTOSTART_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun openDeviceAdminSettings() {
        try {
            if (!PolicyStore.isDeviceAdminActive(reactContext)) {
                AppBlockerAccessibilityService.grantDeviceAdminSetupGraceWindow(20000L)
            }
            val adminComponent = ChildDeviceAdminReceiver.getComponentName(reactContext)
            val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Required for enterprise parental control protection, remote lock, and uninstall blocking."
                )
            }
            val activity = reactContext.currentActivity
            if (activity != null) {
                activity.startActivityForResult(intent, 9401)
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(intent)
            }
        } catch (_: Exception) {
            val fallback = Intent(Settings.ACTION_SECURITY_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        }
    }

    @ReactMethod
    fun openNotificationSettings() {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, reactContext.packageName)
                }
            } else {
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${reactContext.packageName}")
                )
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(intent)
        } catch (_: Exception) {
            val fallback = Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(fallback)
        }
    }

    @ReactMethod
    fun lockGrantedPermissions(promise: Promise) {
        ioExecutor.execute {
            try {
                PolicyStore.collectPermissionSnapshot(reactContext)
                if (PolicyStore.isDeviceOwner(reactContext)) {
                    PolicyStore.enforceUninstallProtection(reactContext)
                }
                promise.resolve(true)
            } catch (e: Exception) {
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun releaseAllProtectionsOnUnbind(promise: Promise) {
        ioExecutor.execute {
            try {
                PolicyStore.releaseAllProtectionsOnUnbind(reactContext)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("UNBIND_RESET_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun applyRemoteDeviceControls(
        isLocked: Boolean,
        isInternetBlocked: Boolean,
        screenAction: String?,
        lockPin: String?,
        promise: Promise
    ) {
        ioExecutor.execute {
            try {
                PolicyStore.applyRemoteDeviceControls(
                    reactContext,
                    isLocked,
                    isInternetBlocked,
                    screenAction,
                    lockPin
                )
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("REMOTE_CONTROL_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun applyProtectionModes(
        installMode: String,
        uninstallMode: String,
        promise: Promise
    ) {
        ioExecutor.execute {
            try {
                PolicyStore.applyProtectionModesImmediate(reactContext, installMode, uninstallMode)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("PROTECTION_MODE_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun applyInstallApproval(
        type: String,
        packageName: String?,
        appName: String?,
        expiresAtMs: Double,
        status: String,
        promise: Promise
    ) {
        ioExecutor.execute {
            try {
                PolicyStore.applyInstallApprovalImmediate(
                    reactContext,
                    type,
                    packageName,
                    appName,
                    expiresAtMs.toLong(),
                    status
                )
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("INSTALL_APPROVAL_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getRecentGalleryPhotos(limit: Int = 36, promise: Promise) {
        ioExecutor.execute {
            try {
                val arr = UsageSessionCollector.collectRecentGalleryThumbnails(reactContext, limit)
                val writable = Arguments.createArray()
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val map = Arguments.createMap().apply {
                        putString("id", obj.optString("id"))
                        putString("filename", obj.optString("filename"))
                        putString("mediaType", obj.optString("mediaType", "IMAGE"))
                        putString("mimeType", obj.optString("mimeType", "image/jpeg"))
                        putDouble("takenAt", obj.optDouble("takenAt"))
                        putInt("width", obj.optInt("width"))
                        putInt("height", obj.optInt("height"))
                        putInt("durationMs", obj.optInt("durationMs", 0))
                        putInt("fileSize", obj.optInt("fileSize", 0))
                        putString("thumbnailBase64", obj.optString("thumbnailBase64"))
                        if (obj.has("highResBase64")) {
                            putString("highResBase64", obj.optString("highResBase64"))
                        }
                    }
                    writable.pushMap(map)
                }
                promise.resolve(writable)
            } catch (e: Exception) {
                promise.reject("GALLERY_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getGalleryPhotoHighRes(mediaId: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val b64 = UsageSessionCollector.collectHighResPhotoBase64(reactContext, mediaId)
                promise.resolve(b64)
            } catch (e: Exception) {
                promise.reject("GALLERY_HIGHRES_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun deleteGalleryPhotos(mediaIds: ReadableArray, promise: Promise) {
        ioExecutor.execute {
            try {
                val ids = mutableListOf<String>()
                for (i in 0 until mediaIds.size()) {
                    mediaIds.getString(i)?.let { ids.add(it) }
                }
                val deleted = UsageSessionCollector.deleteGalleryPhotosByIds(reactContext, ids)
                val writable = Arguments.createArray()
                deleted.forEach { writable.pushString(it) }
                promise.resolve(writable)
            } catch (e: Exception) {
                promise.reject("GALLERY_DELETE_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getSafeBrowserLinkStatus(promise: Promise) {
        val map = Arguments.createMap()
        try {
            val isInstalled = try {
                reactContext.packageManager.getPackageInfo("com.safebrowser", 0)
                true
            } catch (_: Exception) {
                false
            }
            map.putBoolean("installed", isInstalled)
            if (!isInstalled) {
                map.putBoolean("isBound", false)
                map.putString("hardwareId", "")
                promise.resolve(map)
                return
            }

            val uri = android.net.Uri.parse("content://com.safebrowser.linkprovider/status")
            val cursor = reactContext.contentResolver.query(uri, null, null, null, null)
            cursor?.use {
                if (it.moveToFirst()) {
                    val boundInt = it.getInt(it.getColumnIndexOrThrow("isBound"))
                    val hwId = it.getString(it.getColumnIndexOrThrow("hardwareId")) ?: ""
                    map.putBoolean("isBound", boundInt == 1 && hwId.isNotBlank())
                    map.putString("hardwareId", hwId)
                    promise.resolve(map)
                    return
                }
            }
            map.putBoolean("isBound", false)
            map.putString("hardwareId", "")
            promise.resolve(map)
        } catch (_: Exception) {
            map.putBoolean("installed", false)
            map.putBoolean("isBound", false)
            map.putString("hardwareId", "")
            promise.resolve(map)
        }
    }

    @ReactMethod
    fun openSafeBrowser(promise: Promise) {
        val result = Arguments.createMap()
        try {
            val launchIntent = reactContext.packageManager.getLaunchIntentForPackage("com.safebrowser")
            if (launchIntent == null) {
                result.putBoolean("launched", false)
                result.putBoolean("installed", false)
                promise.resolve(result)
                return
            }
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(launchIntent)
            result.putBoolean("launched", true)
            result.putBoolean("installed", true)
            promise.resolve(result)
        } catch (_: Exception) {
            result.putBoolean("launched", false)
            result.putBoolean("installed", false)
            promise.resolve(result)
        }
    }
}
