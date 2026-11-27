package com.childapp

import android.accessibilityservice.AccessibilityService
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.Executors

class AppBlockerAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: AppBlockerAccessibilityService? = null
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val networkExecutor = Executors.newSingleThreadExecutor()

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var appIconView: ImageView? = null
    private var fallbackBadgeView: TextView? = null
    private var titleView: TextView? = null
    private var subtitleView: TextView? = null
    private var statusConfirmationView: TextView? = null
    private var requestPermissionBtn: Button? = null

    private var currentBlockedPackage: String? = null
    private var currentBlockedAppName: String? = null
    private var activeForegroundPackage: String? = null

    @Volatile
    private var isSubmittingRequest: Boolean = false

    @Volatile
    private var isPollingPolicy: Boolean = false

    @Volatile
    private var lastPolicyPollMs: Long = 0L

    @Volatile
    private var suppressUntilMs: Long = 0L

    private lateinit var rulesPrefs: SharedPreferences

    private val prefsListener =
        SharedPreferences.OnSharedPreferenceChangeListener { _, _ ->
            PolicyStore.reloadFromDisk(this)
            reevaluateActiveForegroundApp()
        }

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            try {
                if (System.currentTimeMillis() >= suppressUntilMs) {
                    val rootPkg = try {
                        rootInActiveWindow?.packageName?.toString()
                    } catch (_: Exception) {
                        null
                    }
                    if (
                        !rootPkg.isNullOrBlank() &&
                        rootPkg != packageName &&
                        !CrashSafeAppFilter.isTransientSystemOverlayOrIme(
                            this@AppBlockerAccessibilityService,
                            rootPkg
                        )
                    ) {
                        activeForegroundPackage = rootPkg
                    }

                    // When the blocking overlay is active on screen OR there are pending/temporary unlocks,
                    // poll the server policy directly from native every 2 seconds so that even if Android
                    // throttles the background React Native JS thread, Approve/Reject updates in real time!
                    val now = System.currentTimeMillis()
                    PolicyStore.checkAndExpireLocalUninstallUnlocks(this@AppBlockerAccessibilityService)
                    val shouldPollFast = overlayView != null ||
                        PolicyStore.pendingRequestPackages.isNotEmpty() ||
                        PolicyStore.temporaryUnlocks.isNotEmpty() ||
                        PolicyStore.uninstallUnlocks.isNotEmpty()
                    val pollInterval = if (shouldPollFast) 2000L else 5000L
                    if (now - lastPolicyPollMs >= pollInterval) {
                        pollServerPolicyFromNative()
                    }

                    reevaluateActiveForegroundApp()
                }
            } catch (_: Exception) {
            } finally {
                mainHandler.postDelayed(this, 1500L)
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        suppressUntilMs = 0L
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        PolicyStore.reloadFromDisk(this)
        MonitorForegroundService.startIfNeeded(this)
        rulesPrefs = getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
        rulesPrefs.registerOnSharedPreferenceChangeListener(prefsListener)
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.postDelayed(watchdogRunnable, 1000L)
    }

    /**
     * Native background sync against GET /api/app-management/child-policy/:hardwareId
     * Guarantees real-time overlay reaction to Parent Approve / Reject even when ChildApp UI is in background.
     */
    private fun pollServerPolicyFromNative() {
        if (isPollingPolicy) return
        isPollingPolicy = true
        lastPolicyPollMs = System.currentTimeMillis()

        networkExecutor.execute {
            try {
                PolicyStore.ensureInitialized(this)
                val baseUrl = PolicyStore.getServerBaseUrl(this)
                val rawAndroidId = try {
                    Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
                } catch (_: Exception) {
                    ""
                }
                val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
                if (hwId.isBlank()) return@execute

                val url = URL("$baseUrl/app-management/child-policy/$hwId")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 3500
                    readTimeout = 3500
                    setRequestProperty("Accept", "application/json")
                }

                val code = conn.responseCode
                if (code in 200..299) {
                    val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val rootObj = JSONObject(body)
                    val dataObj = rootObj.optJSONObject("data")
                    if (dataObj != null) {
                        val prevOverlayPkg = currentBlockedPackage
                        val wasPending = prevOverlayPkg != null && PolicyStore.hasPendingRequest(prevOverlayPkg)

                        PolicyStore.applyServerPolicyJson(this, dataObj)

                        mainHandler.post {
                            if (prevOverlayPkg != null && overlayView != null) {
                                val nowRejected = PolicyStore.hasRejectedRequest(prevOverlayPkg)
                                val blockReason = evaluateBlockReasonForPackage(prevOverlayPkg)
                                if (blockReason == null) {
                                    val appLabel = currentBlockedAppName ?: resolveAppLabel(prevOverlayPkg)
                                    Toast.makeText(
                                        this,
                                        "✅ Parent approved access to $appLabel!",
                                        Toast.LENGTH_LONG
                                    ).show()
                                    removeOverlayImmediate()
                                    return@post
                                } else if (wasPending && nowRejected) {
                                    val appLabel = currentBlockedAppName ?: resolveAppLabel(prevOverlayPkg)
                                    updateRequestButtonStateOnMain(
                                        prevOverlayPkg,
                                        "❌ Parent rejected your access request for $appLabel.",
                                        isError = true
                                    )
                                    return@post
                                }
                            }
                            reevaluateActiveForegroundApp()
                        }
                    }
                } else if (code == 404 && PolicyStore.hasServerPolicy) {
                    val errBody = try {
                        conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    } catch (_: Exception) { "" }
                    if (errBody.contains("unbound", ignoreCase = true) || errBody.contains("not found", ignoreCase = true)) {
                        PolicyStore.releaseAllProtectionsOnUnbind(this)
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
            } finally {
                isPollingPolicy = false
            }
        }
    }

    /**
     * Called immediately when Socket.IO receives child:permission_response from Parent.
     */
    fun onParentDecisionReceived(pkg: String, status: String, approvalType: String?, durationMinutes: Int) {
        mainHandler.post {
            val appLabel = resolveAppLabel(pkg)
            if (status.equals("REJECTED", ignoreCase = true)) {
                PolicyStore.markRequestRejected(this, pkg)
                if (currentBlockedPackage == pkg && overlayView != null) {
                    updateRequestButtonStateOnMain(
                        pkg,
                        "❌ Parent rejected your access request for $appLabel.",
                        isError = true
                    )
                }
                Toast.makeText(
                    this,
                    "❌ Parent rejected access to $appLabel",
                    Toast.LENGTH_SHORT
                ).show()
            } else if (status.equals("APPROVED", ignoreCase = true)) {
                PolicyStore.clearRequestStatesForPackage(this, pkg)
                val msg = if (approvalType.equals("PERMANENT", ignoreCase = true)) {
                    "✅ Parent permanently approved $appLabel!"
                } else {
                    "✅ Parent approved $appLabel for $durationMinutes mins!"
                }
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                reevaluateActiveForegroundApp()
            }
        }
    }

    /**
     * Re-evaluates the current foreground app immediately whenever Parent updates
     * AlwaysAllowed, BlockedApps, Temporary Access, AppLimits, or Global Lock in real time.
     */
    fun reevaluateActiveForegroundApp() {
        mainHandler.post {
            if (System.currentTimeMillis() < suppressUntilMs) return@post

            val rootPkg = try {
                rootInActiveWindow?.packageName?.toString()
            } catch (_: Exception) {
                null
            }
            val candidateRoot = if (
                !rootPkg.isNullOrBlank() &&
                rootPkg != packageName &&
                !CrashSafeAppFilter.isTransientSystemOverlayOrIme(this, rootPkg)
            ) {
                rootPkg
            } else {
                null
            }

            val pkg = activeForegroundPackage ?: currentBlockedPackage ?: candidateRoot ?: return@post
            if (pkg == packageName || CrashSafeAppFilter.isCrashSafeApp(this, pkg)) {
                removeOverlayImmediate()
                return@post
            }

            val blockReason = evaluateBlockReasonForPackage(pkg)
            if (blockReason == null) {
                // App is allowed (or temporarily unlocked by Parent) -> immediately remove overlay!
                if (currentBlockedPackage == pkg || overlayView != null) {
                    removeOverlayImmediate()
                }
            } else {
                // App is blocked (or temporary access just expired) -> immediately show/update overlay!
                val label = resolveAppLabel(pkg)
                showOrUpdateOverlayOnMain(label, pkg, blockReason)
            }
        }
    }

    private fun evaluateBlockReasonForPackage(pkg: String): String? {
        if (CrashSafeAppFilter.isCrashSafeApp(this, pkg)) {
            return null
        }

        PolicyStore.ensureInitialized(this)

        if (!PolicyStore.hasServerPolicy) {
            return "Your Parent has blocked this app by default policy."
        }

        val alwaysAllowed = PolicyStore.alwaysAllowedPackages
        if (alwaysAllowed.contains(pkg)) {
            return null
        }

        // Universal App Installer & App Store Interception when installMode != "ALLOW_ALL"
        // (Only blocks if the store/installer is NOT explicitly in alwaysAllowedPackages)
        val isInstallerPackage = isInstallerOrStorePackage(pkg)
        if (isInstallerPackage && PolicyStore.installMode != "ALLOW_ALL") {
            return "App installation is currently blocked by your Parent."
        }

        if (PolicyStore.isDeviceLocked) {
            try {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
                if (dpm.isDeviceOwnerApp(packageName)) {
                    dpm.lockNow()
                }
            } catch (_: Exception) {
            }
            return "This device is currently locked by your Parent."
        }

        if (PolicyStore.isTemporarilyUnlockedNow(pkg)) {
            return null
        }

        val blockedPackages = PolicyStore.blockedPackages
        if (blockedPackages.contains(pkg)) {
            return "Your Parent has blocked access to this app."
        }

        val limitViolation = checkAppLimitRules(pkg, alwaysAllowed, blockedPackages)
        if (limitViolation != null) {
            return limitViolation
        }

        val allowedPackages = PolicyStore.allowedPackages
        if (allowedPackages.contains(pkg)) {
            return null
        }

        return "Your Parent has restricted access to this app."
    }

    private fun checkAppLimitRules(
        pkg: String,
        alwaysAllowed: Set<String>,
        blockedPackages: Set<String>
    ): String? {
        if (alwaysAllowed.contains(pkg) || blockedPackages.contains(pkg)) return null

        val rulesJson = PolicyStore.appLimitRulesJson
        if (rulesJson.isBlank() || rulesJson == "[]") return null

        return try {
            val rulesArray = JSONArray(rulesJson)
            val usageJsonStr = PolicyStore.todayUsageByPackageJson
            val usageMap = JSONObject(usageJsonStr)

            val cal = Calendar.getInstance()
            val dayNames = arrayOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
            val todayDay = dayNames[cal.get(Calendar.DAY_OF_WEEK) - 1]
            val isWeekday = todayDay in setOf("Mon", "Tue", "Wed", "Thu", "Fri")
            val isWeekend = todayDay in setOf("Sat", "Sun")
            val nowMinutesOfDay = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)

            for (i in 0 until rulesArray.length()) {
                val rule = rulesArray.optJSONObject(i) ?: continue
                if (!rule.optBoolean("isActive", true)) continue

                val targets = rule.optJSONArray("targetPackages") ?: continue
                var matchesPkg = false
                val targetList = mutableListOf<String>()
                for (j in 0 until targets.length()) {
                    val t = targets.optString(j)
                    if (t.isNotBlank()) {
                        targetList.add(t)
                        if (t == pkg) matchesPkg = true
                    }
                }
                if (!matchesPkg) continue

                val dayPreset = rule.optString("dayPreset", "EVERY_DAY")
                val dayActive = when (dayPreset) {
                    "EVERY_DAY" -> true
                    "MON_TO_FRI" -> isWeekday
                    "SAT_AND_SUN" -> isWeekend
                    "CUSTOMIZE" -> {
                        val customArr = rule.optJSONArray("customDays")
                        var found = false
                        if (customArr != null) {
                            for (k in 0 until customArr.length()) {
                                if (customArr.optString(k).equals(todayDay, ignoreCase = true)) {
                                    found = true
                                    break
                                }
                            }
                        }
                        found
                    }
                    else -> true
                }
                if (!dayActive) continue
                if (!isInsideGeofence(rule)) continue

                val zoneSuffix = if (rule.optBoolean("geofenceEnabled", false)) {
                    val zName = rule.optString("geofenceName", "").trim()
                    if (zName.isNotEmpty()) " [$zName]" else ""
                } else {
                    ""
                }

                val limitType = rule.optString("limitType", "TOTAL_TIME")
                if (limitType == "DOWNTIME") {
                    val startStr = rule.optString("downtimeStart", "10:00 PM")
                    val endStr = rule.optString("downtimeEnd", "07:00 AM")
                    val startMins = parseTimeSlotToMinutes(startStr)
                    val endMins = parseTimeSlotToMinutes(endStr)
                    if (startMins != null && endMins != null) {
                        val inDowntime = if (startMins <= endMins) {
                            nowMinutesOfDay in startMins..endMins
                        } else {
                            nowMinutesOfDay >= startMins || nowMinutesOfDay <= endMins
                        }
                        if (inDowntime) {
                            return "Downtime schedule active ($startStr - $endStr)$zoneSuffix."
                        }
                    }
                } else if (limitType == "INDIVIDUAL_TIME") {
                    val indObj = rule.optJSONObject("individualLimits")
                    val limitMins = indObj?.optInt(pkg, rule.optInt("totalMinutes", 60))
                        ?: rule.optInt("totalMinutes", 60)
                    val usedMins = usageMap.optInt(pkg, 0)
                    if (usedMins >= limitMins) {
                        return "Daily time limit reached (${limitMins}m)$zoneSuffix."
                    }
                } else if (limitType == "TOTAL_TIME") {
                    val totalLimitMins = rule.optInt("totalMinutes", 60)
                    var groupUsedMins = 0
                    for (tPkg in targetList) {
                        groupUsedMins += usageMap.optInt(tPkg, 0)
                    }
                    if (groupUsedMins >= totalLimitMins) {
                        return "Group daily time limit reached (${totalLimitMins}m)$zoneSuffix."
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun isInsideGeofence(rule: JSONObject): Boolean {
        if (!rule.optBoolean("geofenceEnabled", false)) return true

        val targetLat = rule.optDouble("geofenceLatitude", Double.NaN)
        val targetLng = rule.optDouble("geofenceLongitude", Double.NaN)
        if (targetLat.isNaN() || targetLng.isNaN()) return true

        val radiusMeters = rule.optDouble("geofenceRadiusMeters", 200.0).coerceAtLeast(10.0)

        val hasFine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val hasCoarse = checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return false

        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        val providers = listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER
        )

        var bestLocation: Location? = null
        for (provider in providers) {
            val loc = try {
                lm.getLastKnownLocation(provider)
            } catch (_: SecurityException) {
                null
            } catch (_: Exception) {
                null
            }
            if (loc != null && (bestLocation == null || loc.time > bestLocation.time)) {
                bestLocation = loc
            }
        }
        if (bestLocation == null) return false

        val results = FloatArray(1)
        Location.distanceBetween(
            bestLocation.latitude,
            bestLocation.longitude,
            targetLat,
            targetLng,
            results
        )
        return results[0] <= radiusMeters
    }

    private fun parseTimeSlotToMinutes(slot: String): Int? {
        return try {
            val cleaned = slot.trim().uppercase(Locale.US)
            val parts = cleaned.split(" ")
            val hm = parts[0].split(":")
            var hour = hm[0].toInt()
            val min = if (hm.size > 1) hm[1].toInt() else 0
            val ampm = if (parts.size > 1) parts[1] else ""
            if (ampm == "PM" && hour < 12) hour += 12
            if (ampm == "AM" && hour == 12) hour = 0
            hour * 60 + min
        } catch (_: Exception) {
            null
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return

        val pkg = event.packageName?.toString()
        if (pkg.isNullOrEmpty()) return

        // Intercept "Install" / "Update" / "Get" button clicks inside any App Store, Browser, or File Manager
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_CLICKED) {
            if (PolicyStore.installMode != "ALLOW_ALL") {
                val nodeText = event.text?.joinToString(" ")?.lowercase() ?: ""
                val contentDesc = event.contentDescription?.toString()?.lowercase() ?: ""
                val combined = "$nodeText $contentDesc"
                if (
                    combined.contains("install") ||
                    combined.contains("get") ||
                    combined.contains("download") ||
                    combined.contains("update") ||
                    combined.contains("ইনস্টল") ||
                    combined.contains("ডাউনলোড")
                ) {
                    val isAppStore = isStorePackage(pkg)
                    val isPackageInst = isInstallerPackage(pkg)
                    val isBrowserOrFileManager = isBrowserOrFileManagerPackage(pkg)
                    if (isAppStore || isPackageInst || isBrowserOrFileManager) {
                        mainHandler.post {
                            Toast.makeText(
                                this,
                                "🚫 App installation is blocked by Parent.",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        try {
                            performGlobalAction(GLOBAL_ACTION_BACK)
                        } catch (_: Exception) {}
                        return
                    }
                }
            }
            return
        }

        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            if (isSettingsPackage(pkg) && guardProtectedSettingsScreen(pkg)) {
                return
            }
            if (PolicyStore.externalBrowserProtection && isExternalBrowserPackage(pkg)) {
                inspectExternalBrowserUrlBar(pkg)
            }
            return
        }

        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val cls = event.className?.toString() ?: ""

        if (pkg == packageName) {
            if (cls.contains("MainActivity")) {
                activeForegroundPackage = pkg
                removeOverlay()
            }
            return
        }

        if (CrashSafeAppFilter.isTransientSystemOverlayOrIme(this, pkg)) {
            return
        }

        activeForegroundPackage = pkg

        if (isSettingsPackage(pkg) && guardProtectedSettingsScreen(pkg)) {
            return
        }

        if (CrashSafeAppFilter.isCrashSafeApp(this, pkg)) {
            removeOverlay()
            return
        }

        if (System.currentTimeMillis() < suppressUntilMs) {
            return
        }

        val blockReason = evaluateBlockReasonForPackage(pkg)
        if (blockReason == null) {
            removeOverlay()
            return
        }

        // Hard source-level install blocking: immediately dismiss package installers or app stores
        // to Android Home screen so no background installation can be triggered.
        if (isInstallerOrStorePackage(pkg) && PolicyStore.installMode != "ALLOW_ALL") {
            try {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } catch (_: Exception) {
            }
        }

        if (overlayView != null && currentBlockedPackage == pkg) {
            updateRequestButtonStateOnMain(pkg)
            return
        }

        val label = resolveAppLabel(pkg)
        showOrUpdateOverlay(label, pkg, blockReason)
    }

    private fun isStorePackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.vending" ||
            lower == "com.xiaomi.mipicks" ||
            lower == "com.sec.android.app.samsungapps" ||
            lower == "com.oppo.market" ||
            lower == "com.heytap.market" ||
            lower == "com.vivo.appstore" ||
            lower == "com.huawei.appmarket" ||
            lower == "com.amazon.venezia" ||
            lower == "com.aurora.store" ||
            lower == "org.fdroid.fdroid" ||
            lower == "com.apkpure.aegon" ||
            lower == "com.uptodown" ||
            lower == "com.mi.globalminusscreen" ||
            lower.contains("appmarket") ||
            lower.contains("market")
    }

    private fun isInstallerPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.packageinstaller" ||
            lower == "com.google.android.packageinstaller" ||
            lower == "com.miui.packageinstaller" ||
            lower == "com.samsung.android.packageinstaller" ||
            lower == "com.coloros.packageinstaller" ||
            lower == "com.oppo.packageinstaller" ||
            lower == "com.vivo.packageinstaller" ||
            lower.contains("packageinstaller")
    }

    private fun isInstallerOrStorePackage(pkg: String): Boolean {
        return isStorePackage(pkg) || isInstallerPackage(pkg)
    }

    private var lastInspectedBrowserUrl: String = ""
    private var lastInspectedBrowserMs: Long = 0L

    private fun isExternalBrowserPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.chrome" ||
            lower == "com.google.android.apps.chrome" ||
            lower == "org.mozilla.firefox" ||
            lower == "com.opera.browser" ||
            lower == "com.opera.mini.native" ||
            lower == "com.microsoft.emmx" ||
            lower == "com.brave.browser" ||
            lower == "com.mi.globalbrowser" ||
            lower == "com.sec.android.app.sbrowser" ||
            lower == "com.android.browser"
    }

    private fun inspectExternalBrowserUrlBar(browserPkg: String) {
        val now = System.currentTimeMillis()
        if (now - lastInspectedBrowserMs < 400L) return
        lastInspectedBrowserMs = now

        try {
            val root = rootInActiveWindow ?: return
            val urlText = findUrlBarText(root) ?: return
            val domain = PolicyStore.normalizeDomain(urlText)
            if (domain.isBlank() || !domain.contains(".") || domain.contains(" ")) return

            val reason = PolicyStore.evaluateWebsiteUrl(urlText)
            if (reason != null) {
                try {
                    performGlobalAction(GLOBAL_ACTION_BACK)
                } catch (_: Exception) {}
                showOrUpdateOverlay(domain, domain, reason)
                if (urlText != lastInspectedBrowserUrl) {
                    lastInspectedBrowserUrl = urlText
                    logExternalBrowserAttempt(browserPkg, urlText, "BLOCKED")
                }
            } else if (urlText != lastInspectedBrowserUrl) {
                lastInspectedBrowserUrl = urlText
                logExternalBrowserAttempt(browserPkg, urlText, "ALLOWED")
            }
        } catch (_: Exception) {
        }
    }

    private fun findUrlBarText(node: android.view.accessibility.AccessibilityNodeInfo?): String? {
        if (node == null) return null
        val viewId = node.viewIdResourceName?.lowercase() ?: ""
        val text = node.text?.toString()?.trim() ?: ""
        if (
            text.isNotBlank() &&
            (viewId.contains("url_bar") ||
                viewId.contains("location_bar") ||
                viewId.contains("url_field") ||
                viewId.contains("mozac_browser_toolbar_url_view") ||
                viewId.contains("address_bar"))
        ) {
            return text
        }
        for (i in 0 until node.childCount) {
            val childRes = findUrlBarText(node.getChild(i))
            if (!childRes.isNullOrBlank()) return childRes
        }
        return null
    }

    private fun logExternalBrowserAttempt(browserPkg: String, urlText: String, action: String) {
        networkExecutor.execute {
            try {
                PolicyStore.ensureInitialized(this)
                val baseUrl = PolicyStore.getServerBaseUrl(this)
                val rawAndroidId = try {
                    Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
                } catch (_: Exception) { "" }
                val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
                if (hwId.isBlank()) return@execute

                val fullUrl = if (urlText.startsWith("http")) urlText else "https://$urlText"
                val payload = JSONObject().apply {
                    put("hardwareId", hwId)
                    put("url", fullUrl)
                    put("browserApp", browserPkg)
                    put("action", action)
                }
                val conn = (URL("$baseUrl/safe-browsing/history").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { w ->
                    w.write(payload.toString())
                    w.flush()
                }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }
    }

    private fun isBrowserOrFileManagerPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.chrome" ||
            lower == "com.google.android.apps.chrome" ||
            lower == "org.mozilla.firefox" ||
            lower == "com.opera.browser" ||
            lower == "com.opera.mini.native" ||
            lower == "com.microsoft.emmx" ||
            lower == "com.brave.browser" ||
            lower == "com.mi.globalbrowser" ||
            lower == "com.sec.android.app.sbrowser" ||
            lower == "com.android.browser" ||
            lower == "com.mi.android.globalfileexplorer" ||
            lower == "com.google.android.documentsui" ||
            lower == "com.android.documentsui" ||
            lower == "com.sec.android.app.myfiles" ||
            lower.contains("fileexplorer") ||
            lower.contains("filemanager") ||
            lower.contains("browser")
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            pkg
        }
    }

    private fun resolveAppIcon(pkg: String): Drawable? {
        return try {
            packageManager.getApplicationIcon(pkg)
        } catch (_: Exception) {
            null
        }
    }

    private fun showOrUpdateOverlay(appName: String, pkg: String, reasonText: String) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            showOrUpdateOverlayOnMain(appName, pkg, reasonText)
        } else {
            mainHandler.post {
                showOrUpdateOverlayOnMain(appName, pkg, reasonText)
            }
        }
    }

    private fun showOrUpdateOverlayOnMain(appName: String, pkg: String, reasonText: String) {
        if (System.currentTimeMillis() < suppressUntilMs) return

        val iconDrawable = resolveAppIcon(pkg)

        if (overlayView != null) {
            val pkgChanged = currentBlockedPackage != pkg
            currentBlockedPackage = pkg
            currentBlockedAppName = appName
            titleView?.text = "$appName is Blocked"
            subtitleView?.text = "$reasonText\n($pkg)"
            if (pkgChanged) {
                isSubmittingRequest = false
                if (iconDrawable != null) {
                    appIconView?.setImageDrawable(iconDrawable)
                    appIconView?.visibility = View.VISIBLE
                    fallbackBadgeView?.visibility = View.GONE
                } else {
                    appIconView?.visibility = View.GONE
                    fallbackBadgeView?.visibility = View.VISIBLE
                }
            }
            updateRequestButtonStateOnMain(pkg)
            return
        }

        currentBlockedPackage = pkg
        currentBlockedAppName = appName
        isSubmittingRequest = false
        val root = buildOverlayView(appName, pkg, reasonText, iconDrawable)

        val added = tryAddOverlayView(
            root,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }
        ) || (Settings.canDrawOverlays(this) && tryAddOverlayView(
            root,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }
        ))

        if (added) {
            overlayView = root
            updateRequestButtonStateOnMain(pkg)
        } else {
            overlayView = null
            appIconView = null
            fallbackBadgeView = null
            titleView = null
            subtitleView = null
            statusConfirmationView = null
            requestPermissionBtn = null
            currentBlockedPackage = null
            currentBlockedAppName = null
        }
    }

    private fun updateRequestButtonStateOnMain(
        pkg: String,
        feedbackText: String? = null,
        isError: Boolean = false
    ) {
        val btn = requestPermissionBtn ?: return
        val statusView = statusConfirmationView ?: return
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val alreadyPending = PolicyStore.hasPendingRequest(pkg)
        val wasRejected = PolicyStore.hasRejectedRequest(pkg)
        val appLabel = currentBlockedAppName ?: resolveAppLabel(pkg)

        when {
            isSubmittingRequest -> {
                btn.isEnabled = false
                btn.text = "⏳ Sending Request..."
                btn.background = GradientDrawable().apply {
                    setColor(Color.parseColor("#475569"))
                    cornerRadius = dp(14).toFloat()
                }
                statusView.visibility = View.VISIBLE
                statusView.setTextColor(Color.parseColor("#93C5FD"))
                statusView.text = "Sending access request to Parent Dashboard..."
            }
            alreadyPending -> {
                btn.isEnabled = false
                btn.text = "✓ Request Sent (Pending Approval)"
                btn.background = GradientDrawable().apply {
                    setColor(Color.parseColor("#059669"))
                    cornerRadius = dp(14).toFloat()
                }
                statusView.visibility = View.VISIBLE
                statusView.setTextColor(Color.parseColor("#6EE7B7"))
                statusView.text = feedbackText
                    ?: "✅ Request sent to Parent! Waiting for Parent approval."
            }
            wasRejected -> {
                btn.isEnabled = true
                btn.text = "✋ Request Permission Again"
                btn.background = GradientDrawable().apply {
                    setColor(Color.parseColor("#2563EB"))
                    cornerRadius = dp(14).toFloat()
                }
                statusView.visibility = View.VISIBLE
                statusView.setTextColor(Color.parseColor("#FCA5A5"))
                statusView.text = feedbackText
                    ?: "❌ Parent rejected your access request for $appLabel."
            }
            else -> {
                btn.isEnabled = true
                btn.text = "✋ Request Permission"
                btn.background = GradientDrawable().apply {
                    setColor(Color.parseColor("#2563EB"))
                    cornerRadius = dp(14).toFloat()
                }
                if (!feedbackText.isNullOrBlank()) {
                    statusView.visibility = View.VISIBLE
                    statusView.setTextColor(
                        if (isError) Color.parseColor("#FCA5A5") else Color.parseColor("#93C5FD")
                    )
                    statusView.text = feedbackText
                } else {
                    statusView.visibility = View.GONE
                }
            }
        }
    }

    private fun submitAppAccessRequest() {
        val pkg = currentBlockedPackage ?: return
        val appName = currentBlockedAppName ?: resolveAppLabel(pkg)

        if (isSubmittingRequest || PolicyStore.hasPendingRequest(pkg)) {
            updateRequestButtonStateOnMain(
                pkg,
                "✅ A request for $appName is already pending parent approval."
            )
            return
        }

        isSubmittingRequest = true
        updateRequestButtonStateOnMain(pkg)

        networkExecutor.execute {
            try {
                PolicyStore.ensureInitialized(this)
                val baseUrl = PolicyStore.getServerBaseUrl(this)
                val rawAndroidId = try {
                    Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
                } catch (_: Exception) {
                    ""
                }
                val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
                val devId = PolicyStore.childDeviceId
                val token = PolicyStore.sessionToken

                val isWebsiteDomain = PolicyStore.evaluateWebsiteUrl(pkg) != null
                val requestType = when {
                    isWebsiteDomain -> "WEBSITE_ACCESS"
                    isInstallerOrStorePackage(pkg) -> "APP_INSTALL"
                    else -> "APP_ACCESS"
                }
                val defaultReason = when (requestType) {
                    "WEBSITE_ACCESS" -> "Child requested permission to visit website $appName."
                    "APP_INSTALL" -> "Child requested permission to install or access apps from $appName."
                    else -> "Child requested permission to open $appName."
                }

                val payload = JSONObject().apply {
                    if (devId.isNotBlank()) put("childDeviceId", devId)
                    if (hwId.isNotBlank()) put("hardwareId", hwId)
                    if (token.isNotBlank()) put("sessionToken", token)
                    put("type", requestType)
                    put("packageName", pkg)
                    put("appName", appName)
                    put("reason", defaultReason)
                }

                val url = URL("$baseUrl/device/permission-request")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("Accept", "application/json")
                }

                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(payload.toString())
                    writer.flush()
                }

                val code = conn.responseCode
                val responseText = try {
                    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                    stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                } catch (_: Exception) {
                    ""
                }
                conn.disconnect()

                mainHandler.post {
                    isSubmittingRequest = false
                    if (code in 200..299) {
                        PolicyStore.markRequestPending(this, pkg)
                        val alreadyPending = try {
                            JSONObject(responseText).optBoolean("alreadyPending", false)
                        } catch (_: Exception) {
                            false
                        }
                        val msg = if (alreadyPending) {
                            "✅ Request already sent. Waiting for Parent approval."
                        } else {
                            "✅ Permission request sent to Parent Dashboard!"
                        }
                        updateRequestButtonStateOnMain(pkg, msg, isError = false)
                    } else {
                        val errMsg = try {
                            JSONObject(responseText).optString(
                                "message",
                                "Could not reach Parent server. Make sure device is paired."
                            )
                        } catch (_: Exception) {
                            "Could not send request (HTTP $code). Check server connection."
                        }
                        updateRequestButtonStateOnMain(pkg, "⚠️ $errMsg", isError = true)
                    }
                }
            } catch (_: Exception) {
                mainHandler.post {
                    isSubmittingRequest = false
                    updateRequestButtonStateOnMain(
                        pkg,
                        "⚠️ Connection error: Please check if backend server is reachable.",
                        isError = true
                    )
                }
            }
        }
    }

    private fun tryAddOverlayView(view: View, layoutType: Int): Boolean {
        return try {
            val wm = windowManager
                ?: (getSystemService(Context.WINDOW_SERVICE) as WindowManager).also {
                    windowManager = it
                }

            @Suppress("DEPRECATION")
            val flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_FULLSCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                layoutType,
                flags,
                PixelFormat.OPAQUE
            ).apply {
                gravity = Gravity.CENTER
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }

            wm.addView(view, params)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun buildOverlayView(
        appName: String,
        pkg: String,
        reasonText: String,
        iconDrawable: Drawable?
    ): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val root = object : FrameLayout(this) {
            override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
                if (event?.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                    closeOverlayAndGoHome()
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }.apply {
            setBackgroundColor(Color.parseColor("#0F172A"))
            isClickable = true
            isFocusable = true
            isFocusableInTouchMode = true
            setPadding(dp(22), dp(24), dp(22), dp(24))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(26), dp(32), dp(26), dp(28))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1E293B"))
                cornerRadius = dp(24).toFloat()
                setStroke(dp(1), Color.parseColor("#334155"))
            }
        }

        val iconView = ImageView(this).apply {
            if (iconDrawable != null) {
                setImageDrawable(iconDrawable)
                visibility = View.VISIBLE
            } else {
                visibility = View.GONE
            }
        }
        appIconView = iconView

        val badgeIcon = TextView(this).apply {
            text = "🔒"
            textSize = 42f
            gravity = Gravity.CENTER
            visibility = if (iconDrawable == null) View.VISIBLE else View.GONE
        }
        fallbackBadgeView = badgeIcon

        val lockPill = TextView(this).apply {
            text = "🔒 BLOCKED BY PARENT"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#FCA5A5"))
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(5), dp(12), dp(5))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#450A0A"))
                cornerRadius = dp(999).toFloat()
                setStroke(dp(1), Color.parseColor("#7F1D1D"))
            }
        }

        val title = TextView(this).apply {
            text = "$appName is Blocked"
            textSize = 21f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, dp(6))
        }
        titleView = title

        val subtitle = TextView(this).apply {
            text = "$reasonText\n($pkg)"
            textSize = 13.5f
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(18))
        }
        subtitleView = subtitle

        val confirmationText = TextView(this).apply {
            text = ""
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#6EE7B7"))
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(8), dp(10), dp(14))
            visibility = View.GONE
        }
        statusConfirmationView = confirmationText

        val requestBtn = Button(this).apply {
            text = "✋ Request Permission"
            textSize = 15.5f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#2563EB"))
                cornerRadius = dp(14).toFloat()
            }
            setPadding(dp(20), dp(13), dp(20), dp(13))
            setOnClickListener {
                submitAppAccessRequest()
            }
        }
        requestPermissionBtn = requestBtn

        val closeBtn = Button(this).apply {
            text = "Close & Go Home"
            textSize = 15.5f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#EF4444"))
                cornerRadius = dp(14).toFloat()
            }
            setPadding(dp(20), dp(13), dp(20), dp(13))
            setOnClickListener {
                closeOverlayAndGoHome()
            }
        }

        card.addView(
            iconView,
            LinearLayout.LayoutParams(dp(64), dp(64)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(10)
            }
        )
        card.addView(badgeIcon)
        card.addView(
            lockPill,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        )
        card.addView(title)
        card.addView(subtitle)
        card.addView(confirmationText)

        card.addView(
            requestBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
        )

        card.addView(
            closeBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        val cardParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        )
        root.addView(card, cardParams)
        root.requestFocus()
        return root
    }

    private fun closeOverlayAndGoHome() {
        suppressUntilMs = System.currentTimeMillis() + 650L
        removeOverlayImmediate()

        val wentHome = performGlobalAction(GLOBAL_ACTION_HOME)
        if (!wentHome) {
            try {
                val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(homeIntent)
            } catch (_: Exception) {
            }
        }
    }

    private fun removeOverlay() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            removeOverlayImmediate()
        } else {
            mainHandler.post {
                removeOverlayImmediate()
            }
        }
    }

    private fun removeOverlayImmediate() {
        val view = overlayView ?: return
        val wm = windowManager
        overlayView = null
        appIconView = null
        fallbackBadgeView = null
        titleView = null
        subtitleView = null
        statusConfirmationView = null
        requestPermissionBtn = null
        currentBlockedPackage = null
        currentBlockedAppName = null
        isSubmittingRequest = false
        try {
            wm?.removeViewImmediate(view)
        } catch (_: Exception) {
            try {
                wm?.removeView(view)
            } catch (_: Exception) {
            }
        }
    }

    private var lastSettingsGuardToastMs: Long = 0L

    private fun isSettingsPackage(pkg: String): Boolean {
        return pkg == "com.android.settings" ||
            pkg == "com.miui.securitycenter" ||
            pkg == "com.samsung.android.lool" ||
            pkg == "com.coloros.safecenter" ||
            pkg == "com.oplus.safecenter"
    }

    /**
     * Prevents child from disabling Accessibility, Usage Access, Overlay, Device Admin,
     * or clearing storage/cache/permissions for the Child App inside Settings unless Parent unbinds.
     */
    private fun guardProtectedSettingsScreen(pkg: String): Boolean {
        if (System.currentTimeMillis() < suppressUntilMs) return false
        if (!PolicyStore.hasServerPolicy || PolicyStore.childDeviceId.isBlank()) return false
        val root = try {
            rootInActiveWindow
        } catch (_: Exception) {
            null
        } ?: return false

        val collectedText = StringBuilder()
        var visited = 0
        val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
        queue.add(root)
        while (queue.isNotEmpty() && visited < 85) {
            val node = queue.removeFirst()
            visited++
            val t = node.text?.toString()
            val d = node.contentDescription?.toString()
            if (!t.isNullOrBlank()) collectedText.append(t.lowercase(Locale.ROOT)).append(' ')
            if (!d.isNullOrBlank()) collectedText.append(d.lowercase(Locale.ROOT)).append(' ')
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }

        val screenText = collectedText.toString()
        if (screenText.isBlank()) return false

        val mentionsOurApp = screenText.contains("childapp") ||
            screenText.contains("parental control") ||
            screenText.contains("com.childapp")

        val isDeviceAdminScreen = screenText.contains("device admin")
        if (isDeviceAdminScreen &&
            !screenText.contains("uninstall") &&
            !screenText.contains("clear data") &&
            !screenText.contains("clear storage") &&
            !screenText.contains("force stop")
        ) {
            val isAdminActive = try {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                dpm.isAdminActive(ChildDeviceAdminReceiver.getComponentName(this))
            } catch (_: Exception) {
                false
            }
            // Allow activating Device Admin during setup/re-bind; only guard deactivation when already active.
            if (!isAdminActive) return false
        }

        val isCriticalPermissionPage = screenText.contains("accessibility") ||
            screenText.contains("usage access") ||
            screenText.contains("display over other apps") ||
            screenText.contains("appear on top") ||
            screenText.contains("device admin") ||
            screenText.contains("clear data") ||
            screenText.contains("clear storage") ||
            screenText.contains("clear cache") ||
            screenText.contains("force stop") ||
            screenText.contains("uninstall") ||
            screenText.contains("app permissions") ||
            screenText.contains("permissions")

        if (mentionsOurApp && isCriticalPermissionPage) {
            try {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } catch (_: Exception) {
            }
            val now = System.currentTimeMillis()
            if (now - lastSettingsGuardToastMs > 2500L) {
                lastSettingsGuardToastMs = now
                mainHandler.post {
                    Toast.makeText(
                        this,
                        "🔒 Protected by Parent. Only parent unbind can change these settings.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
            return true
        }
        return false
    }

    fun disableSelfOnUnbind() {
        suppressUntilMs = Long.MAX_VALUE
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.post {
            removeOverlayImmediate()
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    disableSelf()
                }
            } catch (_: Exception) {
            }
        }
    }

    override fun onInterrupt() {
        removeOverlay()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(watchdogRunnable)
        if (::rulesPrefs.isInitialized) {
            rulesPrefs.unregisterOnSharedPreferenceChangeListener(prefsListener)
        }
        if (instance === this) {
            instance = null
        }
        removeOverlayImmediate()
        super.onDestroy()
    }
}
