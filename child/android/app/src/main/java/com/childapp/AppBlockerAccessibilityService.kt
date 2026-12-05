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
    private val powerDnsDecisionCache = java.util.concurrent.ConcurrentHashMap<String, Pair<Boolean, Long>>()
    private val powerDnsInFlight = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var actionBannerView: View? = null
    private val dismissActionBannerRunnable = Runnable {
        removeActionBannerImmediate()
    }
    private var appIconView: ImageView? = null
    private var fallbackBadgeView: TextView? = null
    private var titleView: TextView? = null
    private var subtitleView: TextView? = null
    private var statusConfirmationView: TextView? = null
    private var requestPermissionBtn: Button? = null
    private var deviceLockOverlayView: View? = null
    private var bottomToastView: View? = null
    private var bottomToastDismissRunnable: Runnable? = null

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
            val snap = capturePolicySnapshot()
            PolicyStore.reloadFromDisk(this)
            powerDnsDecisionCache.clear()
            notifyPolicyChangesIfAny(snap)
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
                    // Always run dialog guard so child app self-protection and active install/uninstall blocks work continuously
                    guardInstallerUninstallDialog()
                    if (!PolicyStore.isInstallAllowedNow()) {
                        activeForegroundPackage?.let { fg ->
                            if (isStorePackage(fg) || isInstallerPackage(fg)) {
                                guardActiveStoreOrInstallerInstall(fg)
                            }
                        }
                    }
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
        PolicyStore.onDeviceLockStateChanged = { locked ->
            mainHandler.post {
                if (locked) {
                    showDevicePinLockOverlayOnMain()
                } else {
                    dismissDevicePinLockOverlayOnMain()
                }
            }
        }
        if (PolicyStore.isDeviceLocked) {
            mainHandler.post { showDevicePinLockOverlayOnMain() }
        }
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
                        val snap = capturePolicySnapshot()
                        val prevOverlayPkg = currentBlockedPackage
                        val wasPending = prevOverlayPkg != null && PolicyStore.hasPendingRequest(prevOverlayPkg)

                        PolicyStore.applyServerPolicyJson(this, dataObj)

                        // Also fetch latest Safe Browsing policy so website blocks/unblocks update in real time
                        try {
                            val sbConn = (URL("$baseUrl/safe-browsing/child-policy/$hwId").openConnection() as HttpURLConnection).apply {
                                requestMethod = "GET"
                                connectTimeout = 3500
                                readTimeout = 3500
                                setRequestProperty("Accept", "application/json")
                            }
                            if (sbConn.responseCode in 200..299) {
                                val sbBody = sbConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                                val sbData = JSONObject(sbBody).optJSONObject("data")
                                if (sbData != null) {
                                    PolicyStore.applySafeBrowsingJson(this, sbData)
                                    powerDnsDecisionCache.clear()
                                }
                            }
                            sbConn.disconnect()
                        } catch (_: Exception) {}

                        mainHandler.post {
                            if (prevOverlayPkg != null && overlayView != null) {
                                val nowRejected = PolicyStore.hasRejectedRequest(prevOverlayPkg)
                                val isWebsiteOverlay = prevOverlayPkg.contains(".") &&
                                    !PolicyStore.blockedPackages.contains(prevOverlayPkg) &&
                                    !PolicyStore.alwaysAllowedPackages.contains(prevOverlayPkg)
                                val blockReason = if (isWebsiteOverlay) {
                                    PolicyStore.evaluateWebsiteUrl(prevOverlayPkg)
                                } else {
                                    evaluateBlockReasonForPackage(prevOverlayPkg)
                                }
                                if (blockReason == null) {
                                    val appLabel = currentBlockedAppName ?: resolveAppLabel(prevOverlayPkg)
                                    showModernBottomToast("Parent approved access to $appLabel")
                                    removeOverlayImmediate()
                                    return@post
                                } else if (wasPending && nowRejected) {
                                    val appLabel = currentBlockedAppName ?: resolveAppLabel(prevOverlayPkg)
                                    showModernBottomToast("Parent declined access to $appLabel")
                                    updateRequestButtonStateOnMain(
                                        prevOverlayPkg,
                                        "Parent rejected your access request for $appLabel.",
                                        isError = true
                                    )
                                    return@post
                                }
                            }
                            notifyPolicyChangesIfAny(snap)
                            reevaluateActiveForegroundApp()
                        }
                    }
                } else if (code == 404 && PolicyStore.hasServerPolicy && PolicyStore.childDeviceId.isNotBlank()) {
                    val errBody = try {
                        conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    } catch (_: Exception) { "" }
                    if (errBody.contains("\"unbound\":true", ignoreCase = true) || errBody.contains("\"unbound\": true", ignoreCase = true)) {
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

    fun clearPowerDnsCacheAndReevaluate() {
        powerDnsDecisionCache.clear()
        reevaluateActiveForegroundApp()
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
                        "Parent rejected your access request for $appLabel.",
                        isError = true
                    )
                }
                showModernBottomToast("Parent declined access to $appLabel")
            } else if (status.equals("APPROVED", ignoreCase = true)) {
                PolicyStore.clearRequestStatesForPackage(this, pkg)
                val msg = if (approvalType.equals("PERMANENT", ignoreCase = true)) {
                    "Parent permanently approved $appLabel"
                } else {
                    "Parent approved $appLabel for $durationMinutes mins"
                }
                showModernBottomToast(msg)
                reevaluateActiveForegroundApp()
            }
        }
    }

    private data class PolicySnapshot(
        val hadPolicy: Boolean,
        val isLocked: Boolean,
        val isInternetBlocked: Boolean,
        val blocked: Set<String>,
        val alwaysAllowed: Set<String>,
        val installAllowed: Boolean,
        val installMode: String,
        val uninstallMode: String,
        val rulesJson: String,
        val tempUnlocks: Set<String>,
        val uninstallUnlocks: Set<String>,
        val rejected: Set<String>
    )

    private fun capturePolicySnapshot(): PolicySnapshot {
        val now = System.currentTimeMillis()
        return PolicySnapshot(
            hadPolicy = PolicyStore.hasServerPolicy,
            isLocked = PolicyStore.isDeviceLocked,
            isInternetBlocked = PolicyStore.isInternetBlocked,
            blocked = PolicyStore.blockedPackages.toSet(),
            alwaysAllowed = PolicyStore.alwaysAllowedPackages.toSet(),
            installAllowed = PolicyStore.isInstallAllowedNow(),
            installMode = PolicyStore.installMode,
            uninstallMode = PolicyStore.uninstallMode,
            rulesJson = PolicyStore.appLimitRulesJson,
            tempUnlocks = PolicyStore.temporaryUnlocks.filterValues { it > now }.keys.toSet(),
            uninstallUnlocks = PolicyStore.uninstallUnlocks.filterValues { it > now }.keys.toSet(),
            rejected = PolicyStore.rejectedRequestPackages.toSet()
        )
    }

    private fun notifyPolicyChangesIfAny(prev: PolicySnapshot) {
        if (!prev.hadPolicy || !PolicyStore.hasServerPolicy) return
        val now = System.currentTimeMillis()

        val msg: String? = when {
            !prev.isLocked && PolicyStore.isDeviceLocked ->
                "Device locked by Parent"
            prev.isLocked && !PolicyStore.isDeviceLocked ->
                "Device unlocked by Parent"
            !prev.isInternetBlocked && PolicyStore.isInternetBlocked ->
                "Internet access paused by Parent"
            prev.isInternetBlocked && !PolicyStore.isInternetBlocked ->
                "Internet access restored by Parent"
            else -> {
                val newTempUnlocks = PolicyStore.temporaryUnlocks
                    .filterValues { it > now }.keys
                    .filterNot { prev.tempUnlocks.contains(it) }
                val newUninstUnlocks = PolicyStore.uninstallUnlocks
                    .filterValues { it > now }.keys
                    .filterNot { prev.uninstallUnlocks.contains(it) }
                val newRejected = PolicyStore.rejectedRequestPackages
                    .filterNot { prev.rejected.contains(it) }
                val newlyBlocked = PolicyStore.blockedPackages
                    .filterNot { prev.blocked.contains(it) }
                val newlyUnblocked = prev.blocked
                    .filterNot { PolicyStore.blockedPackages.contains(it) }
                val newlyAlways = PolicyStore.alwaysAllowedPackages
                    .filterNot { prev.alwaysAllowed.contains(it) }
                val nowInstallAllowed = PolicyStore.isInstallAllowedNow()

                when {
                    newTempUnlocks.isNotEmpty() ->
                        "Parent approved access to ${resolveAppLabel(newTempUnlocks.first())}"
                    newUninstUnlocks.isNotEmpty() ->
                        "Parent approved uninstalling ${resolveAppLabel(newUninstUnlocks.first())}"
                    newRejected.isNotEmpty() ->
                        "Parent declined request for ${resolveAppLabel(newRejected.first())}"
                    newlyBlocked.size == 1 ->
                        "${resolveAppLabel(newlyBlocked.first())} blocked by Parent"
                    newlyBlocked.size > 1 ->
                        "${newlyBlocked.size} apps blocked by Parent"
                    newlyUnblocked.size == 1 ->
                        "${resolveAppLabel(newlyUnblocked.first())} unblocked by Parent"
                    newlyUnblocked.size > 1 ->
                        "${newlyUnblocked.size} apps unblocked by Parent"
                    newlyAlways.size == 1 ->
                        "${resolveAppLabel(newlyAlways.first())} set to Always Allowed"
                    newlyAlways.size > 1 ->
                        "${newlyAlways.size} apps set to Always Allowed"
                    !prev.installAllowed && nowInstallAllowed ->
                        "App installation allowed by Parent"
                    prev.installAllowed && !nowInstallAllowed ->
                        "App installation blocked by Parent"
                    prev.uninstallMode != PolicyStore.uninstallMode ->
                        if (PolicyStore.uninstallMode == "ALLOW_ALL") {
                            "App uninstallation allowed by Parent"
                        } else {
                            "App uninstallation protected by Parent"
                        }
                    prev.rulesJson != PolicyStore.appLimitRulesJson ->
                        "App time limits updated by Parent"
                    else -> null
                }
            }
        }

        if (!msg.isNullOrBlank()) {
            showModernBottomToast(msg)
        }
    }

    private fun showModernBottomToast(message: String) {
        mainHandler.post {
            val wm = windowManager ?: return@post
            bottomToastDismissRunnable?.let { mainHandler.removeCallbacks(it) }
            removeBottomToastOnMain()

            val d = resources.displayMetrics.density
            val textView = TextView(this).apply {
                text = message
                setTextColor(Color.WHITE)
                textSize = 13.5f
                gravity = Gravity.CENTER
                maxLines = 2
                setPadding(
                    (18 * d).toInt(),
                    (11 * d).toInt(),
                    (18 * d).toInt(),
                    (11 * d).toInt()
                )
                background = GradientDrawable().apply {
                    setColor(Color.argb(128, 0, 0, 0)) // Black 50% transparent
                    cornerRadius = 22 * d
                }
                alpha = 0f
            }

            val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
            } else if (Settings.canDrawOverlays(this) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                y = (58 * d).toInt()
            }

            try {
                wm.addView(textView, params)
                bottomToastView = textView
                textView.animate().alpha(1f).setDuration(180).start()

                val dismissTask = Runnable {
                    val v = bottomToastView ?: return@Runnable
                    v.animate()
                        .alpha(0f)
                        .setDuration(180)
                        .withEndAction { removeBottomToastOnMain() }
                        .start()
                }
                bottomToastDismissRunnable = dismissTask
                mainHandler.postDelayed(dismissTask, 3200L)
            } catch (_: Exception) {
                bottomToastView = null
            }
        }
    }

    private fun removeBottomToastOnMain() {
        val view = bottomToastView ?: return
        try {
            windowManager?.removeViewImmediate(view)
        } catch (_: Exception) {
            try {
                windowManager?.removeView(view)
            } catch (_: Exception) {}
        }
        bottomToastView = null
    }

    /**
     * Re-evaluates the current foreground app immediately whenever Parent updates
     * AlwaysAllowed, BlockedApps, Temporary Access, AppLimits, or Global Lock in real time.
     */
    fun reevaluateActiveForegroundApp() {
        mainHandler.post {
            if (System.currentTimeMillis() < suppressUntilMs) return@post

            if (PolicyStore.isDeviceLocked) {
                showDevicePinLockOverlayOnMain()
            } else if (deviceLockOverlayView != null) {
                dismissDevicePinLockOverlayOnMain()
            }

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

            val curBlocked = currentBlockedPackage
            if (
                overlayView != null &&
                curBlocked != null &&
                curBlocked.contains(".") &&
                isExternalBrowserPackage(activeForegroundPackage ?: "")
            ) {
                val webBlockReason = PolicyStore.evaluateWebsiteUrl(curBlocked)
                if (webBlockReason == null) {
                    removeOverlayImmediate()
                    return@post
                }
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

        // Universal APK PackageInstaller handling across ALLOW_ALL / APPROVAL_REQUIRED / BLOCK_ALL
        if (isInstallerPackage(pkg)) {
            return if (PolicyStore.isInstallAllowedNow()) {
                null
            } else {
                "App installation is currently blocked by your Parent."
            }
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

        // Block 3rd-party VPN & Proxy apps when VPN/Proxy bypass guard is enabled
        if (PolicyStore.blockVpnsAndProxies && isVpnOrProxyAppPackage(pkg)) {
            return "VPN and Proxy apps are blocked by Parent Network Protection."
        }

        // Strict SafeBrowser-Only Mode: block all external browsers (Chrome, Firefox, Opera, Phoenix, etc.)
        if (PolicyStore.blockExternalBrowsers && isExternalBrowserPackage(pkg)) {
            return "External browsers are disabled by Parent. Please use SafeBrowser."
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
            PolicyStore.ensureTodayUsageFresh(this)
            val rulesArray = JSONArray(rulesJson)
            val usageJsonStr = PolicyStore.todayUsageByPackageJson
            val usageMap = JSONObject(usageJsonStr)
            val usageSecJsonStr = PolicyStore.todayUsageSecondsByPackageJson
            val usageSecMap = JSONObject(usageSecJsonStr)

            val cal = Calendar.getInstance(java.util.TimeZone.getTimeZone("Asia/Dhaka"))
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
                        val inDowntime = if (startMins < endMins) {
                            nowMinutesOfDay in startMins until endMins
                        } else if (startMins > endMins) {
                            nowMinutesOfDay >= startMins || nowMinutesOfDay < endMins
                        } else {
                            false
                        }
                        if (inDowntime) {
                            return "Downtime schedule active ($startStr - $endStr)$zoneSuffix."
                        }
                    }
                } else if (limitType == "INDIVIDUAL_TIME") {
                    val indObj = rule.optJSONObject("individualLimits")
                    val limitMins = indObj?.optInt(pkg, rule.optInt("totalMinutes", 60))
                        ?: rule.optInt("totalMinutes", 60)
                    val usedSecs = usageSecMap.optInt(pkg, usageMap.optInt(pkg, 0) * 60)
                    if (usedSecs >= limitMins * 60) {
                        return "Daily time limit reached (${limitMins}m)$zoneSuffix."
                    }
                } else if (limitType == "TOTAL_TIME") {
                    val totalLimitMins = rule.optInt("totalMinutes", 60)
                    var groupUsedSecs = 0
                    for (tPkg in targetList) {
                        groupUsedSecs += usageSecMap.optInt(tPkg, usageMap.optInt(tPkg, 0) * 60)
                    }
                    if (groupUsedSecs >= totalLimitMins * 60) {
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
        // AND intercept "Uninstall" clicks from any source (Launcher, Settings, Play Store, PackageInstaller, Dialer)
        // AND intercept "Delete" / "Trash" button clicks inside Gallery / Photos / File Manager when preventGalleryDelete is active
        if (
            event.eventType == AccessibilityEvent.TYPE_VIEW_CLICKED ||
            event.eventType == AccessibilityEvent.TYPE_VIEW_LONG_CLICKED
        ) {
            if (pkg == packageName) return
            val nodeText = event.text?.joinToString(" ")?.lowercase(Locale.ROOT) ?: ""
            val contentDesc = event.contentDescription?.toString()?.lowercase(Locale.ROOT) ?: ""
            val sourceText = extractNodeTreeText(event.source, maxNodes = 25, maxDepth = 4)
            val combined = "$nodeText $contentDesc $sourceText"

            // Remember the most recently clicked/long-pressed installed app icon on Launcher/Settings/Store
            if (!combined.contains("uninstall") && !combined.contains("আনইনস্টল")) {
                findInstalledAppInText(combined, allowFallback = false)?.let { matched ->
                    lastInteractedAppCandidate = matched
                    lastInteractedAppMs = System.currentTimeMillis()
                }
            }

            if (event.eventType == AccessibilityEvent.TYPE_VIEW_LONG_CLICKED) {
                return
            }

            if (PolicyStore.preventGalleryDelete && isGalleryOrFilePackage(pkg)) {
                if (
                    combined.contains("delete") ||
                    combined.contains("trash") ||
                    combined.contains("move to bin") ||
                    combined.contains("permanently") ||
                    combined.contains("মুছুন") ||
                    combined.contains("ডিলিট")
                ) {
                    mainHandler.post {
                        Toast.makeText(
                            this,
                            "🚫 Deleting gallery photos is blocked by Parent.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                    try {
                        performGlobalAction(GLOBAL_ACTION_BACK)
                    } catch (_: Exception) {}
                    return
                }
            }

            val rootScreenText = extractAllInteractiveWindowsText(maxNodesPerWin = 65, maxDepth = 6)
            val fullEventAndScreenText = "$combined $rootScreenText"

            // 1. Ironclad Self-Protection: NEVER allow uninstalling, clearing storage/cache, or force-stopping Child App unless unbound
            if (isChildAppSelfTamperAttempt(pkg, combined, rootScreenText)) {
                handleChildAppSelfProtectionTriggered()
                return
            }

            // 2. Intercept Uninstall taps across ALL sources (Launcher, Play Store, Xiaomi/Samsung/Itel/Oppo/Vivo Store, Settings, PackageInstaller)
            if (shouldBlockUninstallInUi(fullEventAndScreenText)) {
                handleBlockedUninstallAttempt(fullEventAndScreenText)
                return
            }

            // 3. Intercept Install taps across ALL sources when Install == BLOCK_ALL
            if (!PolicyStore.isInstallAllowedNow()) {
                val isInstallTap = (
                    combined.contains("install") ||
                        combined.contains("get") ||
                        combined.contains("download") ||
                        combined.contains("update") ||
                        combined.contains("ইনস্টল") ||
                        combined.contains("ডাউনলোড")
                    ) && !combined.contains("uninstall") && !combined.contains("আনইনস্টল")
                if (isInstallTap) {
                    val isAppStore = isStorePackage(pkg)
                    val isPackageInst = isInstallerPackage(pkg)
                    val isBrowserOrFileManager = isBrowserOrFileManagerPackage(pkg)
                    val isLauncherOrSystem = CrashSafeAppFilter.isHomeLauncher(this, pkg) ||
                        isSettingsPackage(pkg) ||
                        pkg.lowercase().contains("dialer")
                    if (isAppStore || isPackageInst || isBrowserOrFileManager || isLauncherOrSystem) {
                        handleBlockedInstallAttempt(pkg)
                        return
                    }
                }
            }
            return
        }

        if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            guardInstallerUninstallDialog()
            if (!PolicyStore.isInstallAllowedNow()) {
                val fg = activeForegroundPackage ?: pkg
                if (isStorePackage(fg) || isInstallerPackage(fg)) {
                    guardActiveStoreOrInstallerInstall(fg)
                }
            }
            return
        }

        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            if (isSettingsPackage(pkg) && guardProtectedSettingsScreen(pkg)) {
                return
            }
            if (!PolicyStore.isInstallAllowedNow() && (isStorePackage(pkg) || isInstallerPackage(pkg))) {
                guardActiveStoreOrInstallerInstall(pkg)
            }
            guardInstallerUninstallDialog()
            if (PolicyStore.externalBrowserProtection && (isExternalBrowserPackage(pkg) || isInAppWebViewHostPackage(pkg))) {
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

        // Always inspect any newly opened window or dialog for Child App self-tampering or an uninstall confirmation BEFORE ignoring non-fullscreen dialogs!
        val clsLowerCheck = cls.lowercase(Locale.ROOT)
        val eventTextLower = (
            (event.text?.joinToString(" ") ?: "") + " " +
                (event.contentDescription?.toString() ?: "")
            ).lowercase(Locale.ROOT)
        val allWinText = extractAllInteractiveWindowsText(maxNodesPerWin = 65, maxDepth = 6)
        val mergedText = "$clsLowerCheck $eventTextLower $allWinText"

        if (isUninstallDialogText(mergedText) || (isInstallerPackage(pkg) && clsLowerCheck.contains("uninstall"))) {
            if (mentionsChildAppInText(mergedText)) {
                handleChildAppSelfProtectionTriggered()
                removeOverlay()
                return
            }
            if (PolicyStore.uninstallMode != "ALLOW_ALL") {
                handleBlockedUninstallAttempt(mergedText)
                removeOverlay()
                return
            }
        }

        if (CrashSafeAppFilter.isTransientSystemOverlayOrIme(this, pkg)) {
            return
        }

        if (isNonFocusedSystemOverlayWindow(event)) {
            return
        }

        if (isInstallerPackage(pkg)) {
            val clsLower = cls.lowercase(Locale.ROOT)
            val rootText = extractAllInteractiveWindowsText(maxNodesPerWin = 65, maxDepth = 6)
            val isUninstallDialog = clsLower.contains("uninstall") ||
                clsLower.contains("delete") ||
                isUninstallDialogText(rootText)

            if (isUninstallDialog) {
                if (mentionsChildAppInText(rootText)) {
                    handleChildAppSelfProtectionTriggered()
                    removeOverlay()
                    return
                }
                if (PolicyStore.uninstallMode != "ALLOW_ALL") {
                    handleBlockedUninstallAttempt(rootText)
                    removeOverlay()
                    return
                } else {
                    removeOverlay()
                    return
                }
            } else {
                // APK PackageInstaller Install screen
                if (PolicyStore.isInstallAllowedNow()) {
                    removeOverlay()
                    return
                } else {
                    handleBlockedInstallAttempt(pkg)
                    removeOverlay()
                    return
                }
            }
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

        if (overlayView != null && currentBlockedPackage == pkg) {
            updateRequestButtonStateOnMain(pkg)
            return
        }

        val label = resolveAppLabel(pkg)
        showOrUpdateOverlay(label, pkg, blockReason)
    }

    private fun isNonFocusedSystemOverlayWindow(event: AccessibilityEvent): Boolean {
        if (event.isFullScreen) return false
        val winId = event.windowId
        if (winId < 0) return false
        return try {
            val matched = windows?.firstOrNull { it.id == winId } ?: return false
            matched.type != android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION &&
                !matched.isFocused &&
                !matched.isActive
        } catch (_: Exception) {
            false
        }
    }

    private fun isStorePackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.vending" ||
            lower == "com.transsnet.store" ||
            lower == "com.transsion.palmstore" ||
            lower == "com.palm.store" ||
            lower == "com.xiaomi.mipicks" ||
            lower == "com.xiaomi.market" ||
            lower == "com.sec.android.app.samsungapps" ||
            lower == "com.oppo.market" ||
            lower == "com.heytap.market" ||
            lower == "com.oplus.appmarket" ||
            lower == "com.vivo.appstore" ||
            lower == "com.bbk.appstore" ||
            lower == "com.huawei.appmarket" ||
            lower == "com.amazon.venezia" ||
            lower == "com.aurora.store" ||
            lower == "org.fdroid.fdroid" ||
            lower == "com.apkpure.aegon" ||
            lower == "com.uptodown" ||
            lower == "com.mi.globalminusscreen" ||
            lower == "com.lenovo.leos.appstore" ||
            lower == "com.indus.appbazaar" ||
            lower.contains("palmstore") ||
            lower.contains("aha.games") ||
            lower.contains("appmarket") ||
            lower.contains("appstore") ||
            lower.contains("mipicks") ||
            lower.contains("samsungapps") ||
            lower.contains("market")
    }

    private fun isInstallerPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.packageinstaller" ||
            lower == "com.google.android.packageinstaller" ||
            lower == "com.miui.packageinstaller" ||
            lower == "com.samsung.android.packageinstaller" ||
            lower == "com.coloros.packageinstaller" ||
            lower == "com.oplus.packageinstaller" ||
            lower == "com.oppo.packageinstaller" ||
            lower == "com.vivo.packageinstaller" ||
            lower == "com.transsion.packageinstaller" ||
            lower == "com.huawei.systemmanager" ||
            lower == "com.android.permissioncontroller" ||
            lower == "com.google.android.permissioncontroller" ||
            lower.contains("packageinstaller")
    }

    private fun isInstallerOrStorePackage(pkg: String): Boolean {
        return isStorePackage(pkg) || isInstallerPackage(pkg)
    }

    private var lastInspectedBrowserUrl: String = ""
    private var lastInspectedBrowserMs: Long = 0L

    private fun isVpnOrProxyAppPackage(pkg: String): Boolean {
        if (pkg == packageName || pkg == "com.safebrowser") return false
        val lower = pkg.lowercase(Locale.ROOT)
        return lower == "com.cloudflare.onedotonedotonedotone" ||
            lower == "com.psiphon3" ||
            lower == "com.psiphon3.subscription" ||
            lower == "ch.protonvpn.android" ||
            lower == "com.nordvpn.android" ||
            lower == "com.surfshark.vpnclient.android" ||
            lower == "com.expressvpn.vpn" ||
            lower == "free.vpn.unblock.proxy.turbovpn" ||
            lower == "com.windscribe.vpn" ||
            lower == "org.torproject.torbrowser" ||
            lower == "org.torproject.android" ||
            lower == "com.tunnelbear.android" ||
            lower == "com.cyberghostvpn.android" ||
            lower.contains(".vpn") ||
            lower.contains("vpn.") ||
            lower.contains("turbovpn") ||
            lower.contains("supervpn") ||
            lower.contains("proxy")
    }

    private fun isInAppWebViewHostPackage(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.ROOT)
        return lower == "com.google.android.googlequicksearchbox" ||
            lower == "com.facebook.katana" ||
            lower == "com.facebook.orca" ||
            lower == "com.instagram.android" ||
            lower == "com.whatsapp" ||
            lower == "org.telegram.messenger" ||
            lower == "com.google.android.gm" ||
            lower == "com.zhiliaoapp.musically" ||
            lower == "com.ss.android.ugc.trill"
    }

    private fun isExternalBrowserPackage(pkg: String): Boolean {
        if (pkg == "com.safebrowser") return false
        val lower = pkg.lowercase(Locale.ROOT)
        return lower == "com.android.chrome" ||
            lower == "com.google.android.apps.chrome" ||
            lower == "com.chrome.beta" ||
            lower == "com.chrome.dev" ||
            lower == "org.mozilla.firefox" ||
            lower == "org.mozilla.focus" ||
            lower == "com.opera.browser" ||
            lower == "com.opera.mini.native" ||
            lower == "com.microsoft.emmx" ||
            lower == "com.brave.browser" ||
            lower == "com.duckduckgo.mobile.android" ||
            lower == "com.uc.browser.en" ||
            lower == "com.ucmobile.intl" ||
            lower == "com.kiwibrowser.browser" ||
            lower == "com.yandex.browser" ||
            lower == "com.vivaldi.browser" ||
            lower == "org.torproject.torbrowser" ||
            lower == "com.transsion.phoenix" ||
            lower == "com.mi.globalbrowser" ||
            lower == "com.android.browser" ||
            lower == "com.sec.android.app.sbrowser" ||
            lower == "com.vivo.browser" ||
            lower == "com.heytap.browser" ||
            lower == "com.coloros.browser" ||
            lower == "com.huawei.browser"
    }

    private fun inspectExternalBrowserUrlBar(browserPkg: String) {
        val now = System.currentTimeMillis()
        if (now - lastInspectedBrowserMs < 350L) return
        lastInspectedBrowserMs = now

        try {
            val root = rootInActiveWindow ?: return

            // 1. Block Incognito / Private Browsing & Browser Secure DNS / DoH Settings when enabled
            if (PolicyStore.blockIncognitoAndDoh && isExternalBrowserPackage(browserPkg)) {
                val screenLower = extractNodeTreeText(root, maxNodes = 40, maxDepth = 5)
                val isIncognito = screenLower.contains("you've gone incognito") ||
                    screenLower.contains("new incognito tab") ||
                    screenLower.contains("incognito mode") ||
                    screenLower.contains("private browsing") ||
                    screenLower.contains("secret mode") ||
                    screenLower.contains("inprivate")
                val isDnsSettings = screenLower.contains("use secure dns") ||
                    screenLower.contains("dns-over-https") ||
                    screenLower.contains("chrome://flags") ||
                    screenLower.contains("chrome://settings/security")
                if (isIncognito || isDnsSettings) {
                    try {
                        performGlobalAction(GLOBAL_ACTION_BACK)
                    } catch (_: Exception) {}
                    try {
                        performGlobalAction(GLOBAL_ACTION_HOME)
                    } catch (_: Exception) {}
                    showModernActionBlockedBanner(
                        badgeText = "BROWSER GUARD",
                        titleText = if (isIncognito) "Incognito Mode Blocked" else "Browser DNS Settings Blocked",
                        messageText = if (isIncognito) {
                            "Private / Incognito browsing is disabled by your Parent."
                        } else {
                            "Changing Browser Secure DNS settings is locked by your Parent."
                        },
                        accentHex = "#2563EB",
                        toastText = if (isIncognito) "🛡️ Incognito mode is blocked by Parent." else "🛡️ Browser DNS settings are locked."
                    )
                    return
                }
            }

            // 2. Inspect URL Bar (works for External Browsers & In-App Custom Tab / WebViews)
            val urlText = findUrlBarText(root) ?: return
            val domain = PolicyStore.normalizeDomain(urlText)
            if (domain.isBlank() || !domain.contains(".") || domain.contains(" ")) return

            // 1st: Check Parent Allow / Block rules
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
                return
            }

            if (PolicyStore.isDomainExplicitlyAllowed(urlText)) {
                if (urlText != lastInspectedBrowserUrl) {
                    lastInspectedBrowserUrl = urlText
                    logExternalBrowserAttempt(browserPkg, urlText, "ALLOWED")
                }
                return
            }

            // 2nd: Check ISP PowerDNS (DoH) if configured
            if (PolicyStore.dohEndpoint.isNotBlank()) {
                val cached = powerDnsDecisionCache[domain]
                val nowMs = System.currentTimeMillis()
                if (cached != null && (nowMs - cached.second) < 5 * 60 * 1000L) {
                    if (!cached.first) {
                        try {
                            performGlobalAction(GLOBAL_ACTION_BACK)
                        } catch (_: Exception) {}
                        showOrUpdateOverlay(domain, domain, "Blocked at DNS layer by ISP PowerDNS")
                        if (urlText != lastInspectedBrowserUrl) {
                            lastInspectedBrowserUrl = urlText
                            logExternalBrowserAttempt(browserPkg, urlText, "BLOCKED", "POWERDNS_RPZ")
                        }
                    } else if (urlText != lastInspectedBrowserUrl) {
                        lastInspectedBrowserUrl = urlText
                        logExternalBrowserAttempt(browserPkg, urlText, "ALLOWED")
                    }
                    return
                }

                verifyExternalBrowserPowerDns(browserPkg, urlText, domain)
                return
            }

            if (urlText != lastInspectedBrowserUrl) {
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

    private fun verifyExternalBrowserPowerDns(browserPkg: String, urlText: String, domain: String) {
        if (!powerDnsInFlight.add(domain)) return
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
                }
                val conn = (URL("$baseUrl/safe-browsing/dns-check").openConnection() as HttpURLConnection).apply {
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
                val code = conn.responseCode
                if (code in 200..299) {
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    val json = JSONObject(body)
                    val allowed = json.optBoolean("allowed", true)
                    val reason = json.optString("reason", "Blocked at DNS layer by ISP PowerDNS")
                    powerDnsDecisionCache[domain] = Pair(allowed, System.currentTimeMillis())

                    if (!allowed) {
                        mainHandler.post {
                            try {
                                performGlobalAction(GLOBAL_ACTION_BACK)
                            } catch (_: Exception) {}
                            showOrUpdateOverlay(domain, domain, reason.ifBlank { "Blocked at DNS layer by ISP PowerDNS" })
                        }
                        if (urlText != lastInspectedBrowserUrl) {
                            lastInspectedBrowserUrl = urlText
                            logExternalBrowserAttempt(browserPkg, urlText, "BLOCKED", "POWERDNS_RPZ")
                        }
                    } else if (urlText != lastInspectedBrowserUrl) {
                        lastInspectedBrowserUrl = urlText
                        logExternalBrowserAttempt(browserPkg, urlText, "ALLOWED")
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
            } finally {
                powerDnsInFlight.remove(domain)
            }
        }
    }

    private fun logExternalBrowserAttempt(
        browserPkg: String,
        urlText: String,
        action: String,
        category: String? = null
    ) {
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
                    if (!category.isNullOrBlank()) {
                        put("category", category)
                    }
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

    private fun isGalleryOrFilePackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.google.android.apps.photos" ||
            lower == "com.transsion.gallery" ||
            lower == "com.android.gallery3d" ||
            lower == "com.miui.gallery" ||
            lower == "com.sec.android.gallery3d" ||
            lower == "com.coloros.gallery3d" ||
            lower == "com.vivo.gallery" ||
            lower.contains("gallery") ||
            lower.contains("photos") ||
            lower.contains("album") ||
            isBrowserOrFileManagerPackage(pkg)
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

    private fun showDevicePinLockOverlayOnMain() {
        if (deviceLockOverlayView != null) return
        val wm = windowManager ?: return
        val d = resources.displayMetrics.density

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0F172A"))
            val pad = (28 * d).toInt()
            setPadding(pad, pad, pad, pad)
        }

        val icon = TextView(this).apply {
            text = "🔒"
            textSize = 46f
            gravity = Gravity.CENTER
        }
        val title = TextView(this).apply {
            text = "Device Locked by Parent"
            textSize = 22f
            setTextColor(Color.WHITE)
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, (14 * d).toInt(), 0, (6 * d).toInt())
        }
        val sub = TextView(this).apply {
            text = "Enter Parent's 4–6 digit PIN to unlock this phone."
            textSize = 14f
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, (22 * d).toInt())
        }

        val pinInput = android.widget.EditText(this).apply {
            hint = "Enter Parent PIN"
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.WHITE)
            textSize = 20f
            gravity = Gravity.CENTER
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or
                android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(android.text.InputFilter.LengthFilter(6))
            setBackgroundColor(Color.parseColor("#1E293B"))
            val p = (14 * d).toInt()
            setPadding(p, p, p, p)
        }

        val errorView = TextView(this).apply {
            text = ""
            textSize = 13f
            setTextColor(Color.parseColor("#F87171"))
            gravity = Gravity.CENTER
            setPadding(0, (10 * d).toInt(), 0, (10 * d).toInt())
            visibility = View.GONE
        }

        val unlockBtn = Button(this).apply {
            text = "Unlock Device"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2563EB"))
            textSize = 15f
            isAllCaps = false
            val vp = (12 * d).toInt()
            setPadding(0, vp, 0, vp)
            setOnClickListener {
                val entered = pinInput.text?.toString()?.trim() ?: ""
                if (entered.length < 4) {
                    errorView.text = "Please enter a valid 4–6 digit PIN."
                    errorView.visibility = View.VISIBLE
                    return@setOnClickListener
                }
                val localPin = PolicyStore.lockPin
                if (localPin.isNotBlank() && entered == localPin) {
                    PolicyStore.unlockLocallyWithPin(this@AppBlockerAccessibilityService)
                    dismissDevicePinLockOverlayOnMain()
                    notifyBackendPinUnlocked(entered)
                    return@setOnClickListener
                }
                errorView.text = "Checking PIN..."
                errorView.setTextColor(Color.parseColor("#93C5FD"))
                errorView.visibility = View.VISIBLE
                networkExecutor.execute {
                    val ok = verifyPinWithBackend(entered)
                    mainHandler.post {
                        if (ok) {
                            PolicyStore.unlockLocallyWithPin(this@AppBlockerAccessibilityService)
                            dismissDevicePinLockOverlayOnMain()
                        } else {
                            errorView.setTextColor(Color.parseColor("#F87171"))
                            errorView.text = "❌ Incorrect PIN. Ask your Parent."
                            errorView.visibility = View.VISIBLE
                        }
                    }
                }
            }
        }

        val inputLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
        val btnLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = (8 * d).toInt() }

        container.addView(icon)
        container.addView(title)
        container.addView(sub)
        container.addView(pinInput, inputLp)
        container.addView(errorView)
        container.addView(unlockBtn, btnLp)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        } else if (Settings.canDrawOverlays(this) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.TRANSLUCENT
        ).apply {
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }

        try {
            wm.addView(container, params)
            deviceLockOverlayView = container
        } catch (_: Exception) {
            deviceLockOverlayView = null
        }
    }

    private fun dismissDevicePinLockOverlayOnMain() {
        val view = deviceLockOverlayView ?: return
        try {
            windowManager?.removeViewImmediate(view)
        } catch (_: Exception) {
            try {
                windowManager?.removeView(view)
            } catch (_: Exception) {}
        }
        deviceLockOverlayView = null
    }

    private fun verifyPinWithBackend(pin: String): Boolean {
        return try {
            PolicyStore.ensureInitialized(this)
            val baseUrl = PolicyStore.getServerBaseUrl(this)
            val payload = JSONObject().apply {
                if (PolicyStore.childDeviceId.isNotBlank()) put("childDeviceId", PolicyStore.childDeviceId)
                if (PolicyStore.hardwareId.isNotBlank()) put("hardwareId", PolicyStore.hardwareId)
                put("pin", pin)
            }
            val conn = (URL("$baseUrl/device/verify-lock-pin").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 6000
                readTimeout = 6000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                it.write(payload.toString())
                it.flush()
            }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..299
        } catch (_: Exception) {
            false
        }
    }

    private fun notifyBackendPinUnlocked(pin: String) {
        networkExecutor.execute {
            verifyPinWithBackend(pin)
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
                    isInstallerPackage(pkg) -> "APP_INSTALL"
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
        suppressUntilMs = System.currentTimeMillis() + 1400L
        activeForegroundPackage = null
        currentBlockedPackage = null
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
    private var lastInstallGuardCheckMs: Long = 0L
    private var lastUninstallToastMs: Long = 0L
    private var lastUninstallRequestMs: Long = 0L
    private var lastInteractedAppCandidate: Pair<String, String>? = null
    private var lastInteractedAppMs: Long = 0L
    private var cachedInstalledAppsMap: List<Pair<String, String>> = emptyList()
    private var lastInstalledAppsCacheMs: Long = 0L

    private fun getInstalledManageableAppsList(): List<Pair<String, String>> {
        val now = System.currentTimeMillis()
        if (cachedInstalledAppsMap.isNotEmpty() && now - lastInstalledAppsCacheMs < 25000L) {
            return cachedInstalledAppsMap
        }
        return try {
            val pm = packageManager
            val apps = pm.getInstalledApplications(0)
            val list = mutableListOf<Pair<String, String>>()
            for (info in apps) {
                val p = info.packageName ?: continue
                if (p == packageName || CrashSafeAppFilter.isCrashSafeApp(this, p)) continue
                val label = try {
                    pm.getApplicationLabel(info)?.toString()?.trim() ?: ""
                } catch (_: Exception) {
                    ""
                }
                if (label.length >= 2) {
                    list.add(p to label)
                }
            }
            // Sort by longest label first so specific names (e.g. "TikTok Lite") match before shorter prefixes
            val sorted = list.sortedByDescending { it.second.length }
            cachedInstalledAppsMap = sorted
            lastInstalledAppsCacheMs = now
            sorted
        } catch (_: Exception) {
            cachedInstalledAppsMap
        }
    }

    private fun findInstalledAppInText(
        rawText: String,
        allowFallback: Boolean = true
    ): Pair<String, String>? {
        val lower = rawText.lowercase(Locale.ROOT)
        if (lower.isNotBlank()) {
            val apps = getInstalledManageableAppsList()
            for ((pkgName, label) in apps) {
                val l = label.lowercase(Locale.ROOT)
                if (l.isNotBlank() && (lower.contains(l) || lower.contains(pkgName.lowercase(Locale.ROOT)))) {
                    return pkgName to label
                }
            }
        }
        if (allowFallback) {
            val candidate = lastInteractedAppCandidate
            if (candidate != null && System.currentTimeMillis() - lastInteractedAppMs < 15000L) {
                return candidate
            }
        }
        return null
    }

    private fun getStoreOrActiveWindowRoots(targetPkg: String): List<android.view.accessibility.AccessibilityNodeInfo> {
        val roots = mutableListOf<android.view.accessibility.AccessibilityNodeInfo>()
        try {
            windows?.forEach { win ->
                val r = try {
                    win.root
                } catch (_: Exception) {
                    null
                }
                if (r != null && r.packageName?.toString() == targetPkg) {
                    roots.add(r)
                }
            }
        } catch (_: Exception) {
        }
        try {
            val activeRoot = rootInActiveWindow
            if (activeRoot != null && activeRoot.packageName?.toString() == targetPkg) {
                if (roots.none { it == activeRoot }) {
                    roots.add(activeRoot)
                }
            }
        } catch (_: Exception) {
        }
        return roots
    }

    private fun extractStoreAppTitle(storePkg: String): String? {
        val roots = getStoreOrActiveWindowRoots(storePkg)
        val ignored = setOf(
            "install", "uninstall", "open", "cancel", "update", "get", "download",
            "pending...", "pending", "installing...", "installing", "downloading...",
            "google play", "play store", "app center", "palm store"
        )
        for (root in roots) {
            val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
            queue.add(root)
            var visited = 0
            while (queue.isNotEmpty() && visited < 120) {
                val node = queue.removeFirst()
                visited++
                val t = node.text?.toString()?.trim() ?: ""
                val d = node.contentDescription?.toString()?.trim() ?: ""
                for (candidate in listOf(t, d)) {
                    val firstLine = candidate.lines().firstOrNull()?.trim() ?: ""
                    val lower = firstLine.lowercase(Locale.ROOT)
                    if (
                        firstLine.length in 2..45 &&
                        lower !in ignored &&
                        !lower.contains("rating") &&
                        !lower.contains("reviews") &&
                        !lower.contains("downloads") &&
                        !lower.contains("search") &&
                        !lower.contains("mb")
                    ) {
                        return firstLine
                    }
                }
                for (i in 0 until node.childCount) {
                    node.getChild(i)?.let { queue.add(it) }
                }
            }
        }
        return null
    }

    private fun tryCancelStoreDownloadInRoots(storePkg: String): Boolean {
        val roots = getStoreOrActiveWindowRoots(storePkg)
        var clickedCancel = false
        for (root in roots) {
            val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
            queue.add(root)
            var visited = 0
            var hasActiveInstall = false
            var cancelNode: android.view.accessibility.AccessibilityNodeInfo? = null
            while (queue.isNotEmpty() && visited < 260) {
                val node = queue.removeFirst()
                visited++
                val t = node.text?.toString()?.lowercase(Locale.ROOT) ?: ""
                val d = node.contentDescription?.toString()?.lowercase(Locale.ROOT) ?: ""
                val combined = "$t $d"
                if (
                    combined.contains("pending") ||
                    combined.contains("installing") ||
                    combined.contains("downloading") ||
                    combined.contains("waiting for") ||
                    combined.contains("% of") ||
                    (combined.contains("download progress") && !combined.contains("install error"))
                ) {
                    hasActiveInstall = true
                }
                if (
                    cancelNode == null &&
                    (t.trim() == "cancel" ||
                        d.trim() == "cancel" ||
                        t.contains("cancel") ||
                        d.contains("cancel"))
                ) {
                    var clickable: android.view.accessibility.AccessibilityNodeInfo? = node
                    var steps = 0
                    while (clickable != null && !clickable.isClickable && steps < 6) {
                        clickable = clickable.parent
                        steps++
                    }
                    if (clickable != null && clickable.isClickable) {
                        cancelNode = clickable
                    }
                }
                for (i in 0 until node.childCount) {
                    node.getChild(i)?.let { queue.add(it) }
                }
            }
            if (cancelNode != null && (hasActiveInstall || isStorePackage(storePkg))) {
                try {
                    if (cancelNode.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)) {
                        clickedCancel = true
                    }
                } catch (_: Exception) {
                }
            }
        }
        return clickedCancel
    }

    private fun scheduleRepeatedStoreInstallCancel(storePkg: String, appNameHint: String?) {
        val resolvedTitle = appNameHint?.takeIf { it.isNotBlank() }
            ?: extractStoreAppTitle(storePkg)
            ?: "App Installation"

        // Immediate cancel attempt
        tryCancelStoreDownloadInRoots(storePkg)

        // Repeated cancel sweeps across all windows so Play Store/OEM stores
        // cannot continue downloading/installing in the background.
        val delays = longArrayOf(140L, 320L, 600L, 950L, 1400L, 2000L, 2800L)
        for (delayMs in delays) {
            mainHandler.postDelayed({
                if (!PolicyStore.isInstallAllowedNow()) {
                    tryCancelStoreDownloadInRoots(storePkg)
                }
            }, delayMs)
        }

        mainHandler.postDelayed({
            if (!PolicyStore.isInstallAllowedNow()) {
                showModernActionBlockedBanner(
                    badgeText = "INSTALL PROTECTED",
                    titleText = "App Installation Blocked",
                    messageText = "Parent has blocked installing '$resolvedTitle' on this device.",
                    accentHex = "#EF4444",
                    toastText = "🔒 App install is blocked by your Parent."
                )
            }
        }, 350L)
    }

    private fun extractNodeTreeText(
        root: android.view.accessibility.AccessibilityNodeInfo?,
        maxNodes: Int = 25,
        maxDepth: Int = 4
    ): String {
        if (root == null) return ""
        val sb = StringBuilder()
        val queue = ArrayDeque<Pair<android.view.accessibility.AccessibilityNodeInfo, Int>>()
        queue.add(root to 0)
        var visited = 0
        while (queue.isNotEmpty() && visited < maxNodes) {
            val (node, depth) = queue.removeFirst()
            visited++
            node.text?.toString()?.takeIf { it.isNotBlank() }?.let {
                sb.append(it.lowercase(Locale.ROOT)).append(' ')
            }
            node.contentDescription?.toString()?.takeIf { it.isNotBlank() }?.let {
                sb.append(it.lowercase(Locale.ROOT)).append(' ')
            }
            if (depth < maxDepth) {
                for (i in 0 until node.childCount) {
                    node.getChild(i)?.let { queue.add(it to (depth + 1)) }
                }
            }
        }
        return sb.toString()
    }

    private fun extractAllInteractiveWindowsText(
        maxNodesPerWin: Int = 55,
        maxDepth: Int = 6
    ): String {
        val sb = StringBuilder()
        try {
            val active = rootInActiveWindow
            if (active != null) {
                sb.append(extractNodeTreeText(active, maxNodesPerWin, maxDepth)).append(' ')
            }
        } catch (_: Exception) {
        }
        try {
            windows?.forEach { win ->
                val r = try { win.root } catch (_: Exception) { null }
                if (r != null && r.packageName?.toString() != packageName) {
                    sb.append(extractNodeTreeText(r, maxNodesPerWin, maxDepth)).append(' ')
                }
            }
        } catch (_: Exception) {
        }
        return sb.toString().lowercase(Locale.ROOT)
    }

    private fun isUninstallDialogText(rawText: String): Boolean {
        val lower = rawText.lowercase(Locale.ROOT)
        return lower.contains("do you want to uninstall") ||
            lower.contains("uninstall this app") ||
            lower.contains("want to uninstall") ||
            lower.contains("uninstall app") ||
            lower.contains("will be uninstalled") ||
            lower.contains("uninstall from all") ||
            lower.contains("uninstall for all") ||
            lower.contains("delete all its data") ||
            lower.contains("remove this app") ||
            lower.contains("আনইনস্টল করতে চান") ||
            lower.contains("আনইন্সটল করতে চান") ||
            (lower.contains("uninstall") && lower.contains("cancel")) ||
            (lower.contains("uninstall?") && lower.contains("ok")) ||
            (lower.contains("আনইনস্টল") && (lower.contains("বাতিল") || lower.contains("cancel")))
    }

    private fun shouldBlockUninstallGlobally(): Boolean {
        return PolicyStore.uninstallMode != "ALLOW_ALL"
    }

    private fun isUninstallBlockedForScreen(@Suppress("UNUSED_PARAMETER") screenText: String): Boolean {
        return PolicyStore.uninstallMode != "ALLOW_ALL"
    }

    private fun dismissCancelButtonsInAllWindows() {
        try {
            val roots = mutableListOf<android.view.accessibility.AccessibilityNodeInfo>()
            try {
                rootInActiveWindow?.let { roots.add(it) }
            } catch (_: Exception) {}
            try {
                windows?.forEach { w ->
                    val r = try { w.root } catch (_: Exception) { null }
                    if (r != null && roots.none { it == r }) {
                        roots.add(r)
                    }
                }
            } catch (_: Exception) {}

            for (root in roots) {
                val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
                queue.add(root)
                var visited = 0
                while (queue.isNotEmpty() && visited < 80) {
                    val node = queue.removeFirst()
                    visited++
                    val t = node.text?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
                    val d = node.contentDescription?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
                    val viewId = node.viewIdResourceName?.lowercase(Locale.ROOT) ?: ""
                    if (
                        t == "cancel" ||
                        d == "cancel" ||
                        t == "বাতিল" ||
                        d == "বাতিল" ||
                        viewId.endsWith(":id/button2")
                    ) {
                        var clickable: android.view.accessibility.AccessibilityNodeInfo? = node
                        var steps = 0
                        while (clickable != null && !clickable.isClickable && steps < 5) {
                            clickable = clickable.parent
                            steps++
                        }
                        if (clickable != null && clickable.isClickable) {
                            clickable.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)
                            break
                        }
                    }
                    for (i in 0 until node.childCount) {
                        node.getChild(i)?.let { queue.add(it) }
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun handleBlockedUninstallAttempt(@Suppress("UNUSED_PARAMETER") screenText: String) {
        // 1. Immediately click Cancel button on the uninstall confirmation dialog across all interactive windows
        dismissCancelButtonsInAllWindows()

        // 2. Immediately navigate BACK and schedule follow-up sweeps so no background uninstall can proceed
        try {
            performGlobalAction(GLOBAL_ACTION_BACK)
        } catch (_: Exception) {
        }
        val sweeps = longArrayOf(90L, 220L, 420L)
        for (delay in sweeps) {
            mainHandler.postDelayed({
                if (PolicyStore.uninstallMode != "ALLOW_ALL") {
                    dismissCancelButtonsInAllWindows()
                    if (isUninstallDialogText(extractAllInteractiveWindowsText(maxNodesPerWin = 50, maxDepth = 5))) {
                        try {
                            performGlobalAction(GLOBAL_ACTION_BACK)
                        } catch (_: Exception) {}
                        try {
                            performGlobalAction(GLOBAL_ACTION_HOME)
                        } catch (_: Exception) {}
                    }
                }
            }, delay)
        }

        val now = System.currentTimeMillis()
        if (now - lastUninstallToastMs > 1800L) {
            lastUninstallToastMs = now
            showModernActionBlockedBanner(
                badgeText = "UNINSTALL PROTECTED",
                titleText = "App Uninstallation Blocked",
                messageText = "Your Parent has blocked uninstalling apps on this device.",
                accentHex = "#DC2626",
                toastText = "🛡️ App uninstallation is blocked by your Parent."
            )
        }
    }

    private fun handleBlockedInstallAttempt(sourcePkg: String) {
        tryCancelStoreDownloadInRoots(sourcePkg)
        dismissCancelButtonsInAllWindows()

        val cancelSweeps = longArrayOf(120L, 280L, 550L, 950L, 1500L)
        for (delay in cancelSweeps) {
            mainHandler.postDelayed({
                if (!PolicyStore.isInstallAllowedNow()) {
                    tryCancelStoreDownloadInRoots(sourcePkg)
                }
            }, delay)
        }

        if (isInstallerPackage(sourcePkg)) {
            try {
                performGlobalAction(GLOBAL_ACTION_BACK)
            } catch (_: Exception) {}
            try {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } catch (_: Exception) {}
        }

        val now = System.currentTimeMillis()
        if (now - lastInstallPromptMs > 1800L) {
            lastInstallPromptMs = now
            showModernActionBlockedBanner(
                badgeText = "INSTALL PROTECTED",
                titleText = "App Installation Blocked",
                messageText = "Your Parent has blocked installing new apps on this device.",
                accentHex = "#2563EB",
                toastText = "🛡️ App installation is blocked by your Parent."
            )
        }
    }

    private fun mentionsChildAppInText(rawText: String): Boolean {
        val lower = rawText.lowercase(Locale.ROOT)
        val ourLabel = resolveAppLabel(packageName).lowercase(Locale.ROOT)
        val sbLabel = resolveAppLabel("com.safebrowser").lowercase(Locale.ROOT)
        return lower.contains(packageName.lowercase(Locale.ROOT)) ||
            lower.contains("childapp") ||
            lower.contains("parental control") ||
            lower.contains("com.safebrowser") ||
            lower.contains("safebrowser") ||
            lower.contains("safe browser") ||
            (ourLabel.length >= 3 && lower.contains(ourLabel)) ||
            (sbLabel.length >= 3 && sbLabel != "com.safebrowser" && lower.contains(sbLabel))
    }

    private fun isPermissionControllerPackage(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.ROOT)
        return lower == "com.google.android.permissioncontroller" ||
            lower == "com.android.permissioncontroller"
    }

    private fun isRuntimePermissionGrantPrompt(pkg: String, screenText: String): Boolean {
        if (!isPermissionControllerPackage(pkg)) return false
        val lower = screenText.lowercase(Locale.ROOT)
        // Settings -> App permissions / Permission manager screens are NOT grant dialogs
        if (
            lower.contains("app permissions") ||
            lower.contains("permission manager") ||
            lower.contains("remove permissions if app isn't used") ||
            lower.contains("pause app activity if unused") ||
            lower.contains("app info")
        ) {
            return false
        }
        val hasPromptPhrasing =
            (lower.contains("allow") && (lower.contains("to ") || lower.contains("while using") || lower.contains("only this time"))) ||
            lower.contains("while using the app") ||
            lower.contains("only this time")
        if (!hasPromptPhrasing) return false

        // Only treat as a grant dialog if the corresponding runtime permission is not yet granted
        if (lower.contains("camera") && checkSelfPermission(android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return true
        }
        if ((lower.contains("location") || lower.contains("approximate") || lower.contains("precise")) &&
            checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) {
            return true
        }
        if ((lower.contains("call log") || lower.contains("contacts") || lower.contains("phone")) &&
            (checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(android.Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED)
        ) {
            return true
        }
        if ((lower.contains("sms") || lower.contains("text message")) &&
            checkSelfPermission(android.Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED
        ) {
            return true
        }
        if (lower.contains("notification") && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return true
        }
        return false
    }

    private fun areAllRuntimePermissionsGranted(): Boolean {
        val cam = checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val loc = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val call = checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED
        val sms = checkSelfPermission(android.Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
        val notif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        return cam && loc && call && sms && notif
    }

    private fun isChildAppSelfTamperAttempt(
        eventPkg: String,
        clickText: String,
        screenText: String
    ): Boolean {
        if (PolicyStore.childDeviceId.isBlank() && PolicyStore.lockedGrantedPermissions.isEmpty()) return false
        if (isRuntimePermissionGrantPrompt(eventPkg, "$clickText $screenText")) return false
        val combined = "$clickText $screenText".lowercase(Locale.ROOT)
        if (!mentionsChildAppInText(combined)) return false

        val isTamperAction = clickText.contains("uninstall") ||
            clickText.contains("আনইনস্টল") ||
            clickText.contains("clear data") ||
            clickText.contains("clear storage") ||
            clickText.contains("clear cache") ||
            clickText.contains("manage space") ||
            clickText.contains("force stop") ||
            clickText.contains("disable") ||
            clickText.contains("deactivate") ||
            clickText.contains("delete data") ||
            clickText.contains("storage & cache") ||
            clickText.contains("storage usage") ||
            clickText.contains("turn off") ||
            clickText.contains("stop") ||
            clickText.contains("don't allow") ||
            clickText.contains("not allowed") ||
            clickText.contains("ask every time") ||
            clickText.contains("deny") ||
            clickText.contains("remove") ||
            clickText.contains("revoke") ||
            clickText.contains("restrict") ||
            clickText.contains("pause app activity") ||
            isUninstallDialogText(combined)

        if (isTamperAction) return true

        // Also block if the user long-presses Child App on Launcher and taps App Info / Uninstall
        if (
            (CrashSafeAppFilter.isHomeLauncher(this, eventPkg) || isInstallerPackage(eventPkg)) &&
            (clickText.contains("app info") || clickText.contains("uninstall") || clickText.contains("remove"))
        ) {
            return true
        }
        return false
    }

    private fun handleChildAppSelfProtectionTriggered() {
        dismissCancelButtonsInAllWindows()
        try {
            performGlobalAction(GLOBAL_ACTION_BACK)
        } catch (_: Exception) {}
        try {
            performGlobalAction(GLOBAL_ACTION_HOME)
        } catch (_: Exception) {}

        mainHandler.postDelayed({
            dismissCancelButtonsInAllWindows()
            try {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } catch (_: Exception) {}
        }, 120L)

        val now = System.currentTimeMillis()
        if (now - lastSettingsGuardToastMs > 1800L) {
            lastSettingsGuardToastMs = now
            showModernActionBlockedBanner(
                badgeText = "CORE DEVICE GUARD",
                titleText = "Parental Control Protected",
                messageText = "Uninstalling, Force Stop, or clearing Storage & Cache is locked until your Parent unbinds this device.",
                accentHex = "#7C3AED",
                toastText = "🔒 Protected by Parent. Unbind from Parent App to modify or uninstall."
            )
        }
    }

    private fun removeActionBannerImmediate() {
        val view = actionBannerView ?: return
        actionBannerView = null
        try {
            windowManager?.removeViewImmediate(view)
        } catch (_: Exception) {
            try {
                windowManager?.removeView(view)
            } catch (_: Exception) {}
        }
    }

    /**
     * Displays a modern floating UI notification card at the top of the screen + a clean Toast message.
     * Auto-dismisses after 3.2 seconds or when tapped.
     */
    private fun showModernActionBlockedBanner(
        badgeText: String,
        titleText: String,
        messageText: String,
        accentHex: String,
        toastText: String
    ) {
        mainHandler.post {
            try {
                Toast.makeText(this, toastText, Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {}

            try {
                mainHandler.removeCallbacks(dismissActionBannerRunnable)
                removeActionBannerImmediate()

                val density = resources.displayMetrics.density
                fun dp(v: Int): Int = (v * density).toInt()

                val outerWrap = FrameLayout(this).apply {
                    setPadding(dp(16), dp(44), dp(16), dp(12))
                    isClickable = true
                    setOnClickListener {
                        mainHandler.removeCallbacks(dismissActionBannerRunnable)
                        removeActionBannerImmediate()
                    }
                }

                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(18), dp(16), dp(18), dp(16))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor("#FFFFFF"))
                        cornerRadius = dp(20).toFloat()
                        setStroke(dp(2), Color.parseColor(accentHex))
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        elevation = dp(12).toFloat()
                    }
                }

                val topRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }

                val shieldBadge = TextView(this).apply {
                    text = "🛡️ $badgeText"
                    textSize = 10.5f
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(Color.WHITE)
                    setPadding(dp(10), dp(4), dp(10), dp(4))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor(accentHex))
                        cornerRadius = dp(999).toFloat()
                    }
                }

                val dismissHint = TextView(this).apply {
                    text = "✕"
                    textSize = 14f
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(Color.parseColor("#9CA3AF"))
                    gravity = Gravity.END
                    layoutParams = LinearLayout.LayoutParams(
                        0,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        1f
                    )
                }

                topRow.addView(shieldBadge)
                topRow.addView(dismissHint)

                val titleView = TextView(this).apply {
                    text = titleText
                    textSize = 16.5f
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(Color.parseColor("#111827"))
                    setPadding(0, dp(10), 0, dp(4))
                }

                val msgView = TextView(this).apply {
                    text = messageText
                    textSize = 13f
                    setTextColor(Color.parseColor("#4B5563"))
                }

                card.addView(topRow)
                card.addView(titleView)
                card.addView(msgView)

                outerWrap.addView(
                    card,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.WRAP_CONTENT
                    )
                )

                val wm = windowManager
                    ?: (getSystemService(Context.WINDOW_SERVICE) as WindowManager).also {
                        windowManager = it
                    }

                @Suppress("DEPRECATION")
                val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN

                val tryTypes = mutableListOf<Int>()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                    tryTypes.add(WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY)
                }
                if (Settings.canDrawOverlays(this)) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        tryTypes.add(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY)
                    } else {
                        @Suppress("DEPRECATION")
                        tryTypes.add(WindowManager.LayoutParams.TYPE_PHONE)
                    }
                }

                var added = false
                for (t in tryTypes) {
                    try {
                        val params = WindowManager.LayoutParams(
                            WindowManager.LayoutParams.MATCH_PARENT,
                            WindowManager.LayoutParams.WRAP_CONTENT,
                            t,
                            flags,
                            PixelFormat.TRANSLUCENT
                        ).apply {
                            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                        }
                        wm.addView(outerWrap, params)
                        actionBannerView = outerWrap
                        added = true
                        break
                    } catch (_: Exception) {}
                }

                if (added) {
                    mainHandler.postDelayed(dismissActionBannerRunnable, 3400L)
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun showUninstallApprovalPrompt(targetPkg: String?, targetAppName: String?) {
        val displayLabel = targetAppName?.takeIf { it.isNotBlank() }
            ?: targetPkg?.let { resolveAppLabel(it) }
            ?: "this app"

        // Automatically send the APP_UNINSTALL request so Parent immediately gets the notification
        submitUninstallPermissionRequest(targetPkg, displayLabel)

        mainHandler.post {
            try {
                val dialog = android.app.AlertDialog.Builder(
                    this,
                    android.R.style.Theme_DeviceDefault_Light_Dialog_Alert
                )
                    .setTitle("🔒 Uninstall Approval Required")
                    .setMessage("Uninstalling \"$displayLabel\" requires Parent approval. A request has been sent to your Parent. You can uninstall once Parent approves.")
                    .setPositiveButton("OK", null)
                    .create()

                val windowType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                } else {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_PHONE
                }
                dialog.window?.setType(windowType)
                dialog.show()
            } catch (_: Exception) {
                Toast.makeText(
                    this,
                    "🔒 Uninstall request for \"$displayLabel\" sent to Parent!",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    private fun submitUninstallPermissionRequest(targetPkg: String?, appName: String) {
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

                val resolvedPkg = targetPkg?.takeIf { it.isNotBlank() }
                    ?: findInstalledAppInText(appName, allowFallback = true)?.first
                    ?: return@execute

                val payload = JSONObject().apply {
                    if (devId.isNotBlank()) put("childDeviceId", devId)
                    if (hwId.isNotBlank()) put("hardwareId", hwId)
                    put("type", "APP_UNINSTALL")
                    put("packageName", resolvedPkg)
                    put("appName", appName)
                    put("reason", "Child requested permission to uninstall $appName.")
                }

                val url = URL("$baseUrl/device/permission-request")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 5000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("Accept", "application/json")
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(payload.toString())
                    writer.flush()
                }
                val code = conn.responseCode
                conn.disconnect()

                mainHandler.post {
                    if (code in 200..299) {
                        Toast.makeText(
                            this,
                            "✅ Uninstall request for \"$appName\" sent to Parent!",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun shouldBlockUninstallInUi(combinedText: String): Boolean {
        if (PolicyStore.uninstallMode == "ALLOW_ALL") return false
        val lower = combinedText.lowercase(Locale.ROOT)
        val isUninstallTap = lower.contains("uninstall") ||
            lower.contains("remove app") ||
            lower.contains("delete app") ||
            lower.contains("আনইনস্টল") ||
            lower.contains("আনইন্সটল") ||
            isUninstallDialogText(lower)
        return isUninstallTap
    }

    private fun guardActiveStoreOrInstallerInstall(pkg: String) {
        if (PolicyStore.isInstallAllowedNow()) return
        val now = System.currentTimeMillis()
        if (now - lastInstallGuardCheckMs < 250L) return
        lastInstallGuardCheckMs = now

        val root = try {
            rootInActiveWindow
        } catch (_: Exception) {
            null
        } ?: return

        if (isInstallerPackage(pkg)) {
            val screenText = extractNodeTreeText(root, maxNodes = 45, maxDepth = 5)
            if (screenText.contains("install") && !screenText.contains("uninstall")) {
                handleBlockedInstallAttempt(pkg)
            }
            return
        }

        // Inside Play Store or OEM App Store: if an app download/install is Pending/Downloading/Installing,
        // automatically click Cancel and show the modern Install Blocked UI card.
        if (tryCancelStoreDownloadInRoots(pkg)) {
            handleBlockedInstallAttempt(pkg)
        }
    }

    private var lastInstallPromptMs: Long = 0L

    private fun guardInstallerUninstallDialog() {
        val now = System.currentTimeMillis()
        if (now - lastInstallGuardCheckMs < 80L) return
        lastInstallGuardCheckMs = now

        val screenText = extractAllInteractiveWindowsText(maxNodesPerWin = 75, maxDepth = 7)
        if (screenText.isBlank()) return

        if (isUninstallDialogText(screenText)) {
            // 1. Ironclad Self-Protection: NEVER allow uninstalling the Child App even if uninstallMode == ALLOW_ALL
            if (mentionsChildAppInText(screenText)) {
                handleChildAppSelfProtectionTriggered()
                return
            }
            // 2. General App Uninstall Protection: block if uninstallMode != ALLOW_ALL
            if (PolicyStore.uninstallMode != "ALLOW_ALL") {
                handleBlockedUninstallAttempt(screenText)
            }
        }
    }

    private fun isSettingsPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return lower == "com.android.settings" ||
            lower == "com.google.android.permissioncontroller" ||
            lower == "com.android.permissioncontroller" ||
            lower == "com.miui.securitycenter" ||
            lower == "com.samsung.android.lool" ||
            lower == "com.coloros.safecenter" ||
            lower == "com.oplus.safecenter" ||
            lower == "com.vivo.permissionmanager" ||
            lower == "com.iqoo.secure" ||
            lower == "com.huawei.systemmanager" ||
            lower == "com.transsion.phonemaster" ||
            lower == "com.transsion.phonemanager" ||
            lower == "com.transsion.ossettingsext"
    }

    /**
     * Prevents child from disabling Accessibility, Usage Access, Overlay, Device Admin,
     * or clearing storage/cache/permissions/uninstalling the Child App inside Settings unless Parent unbinds.
     */
    private fun guardProtectedSettingsScreen(pkg: String): Boolean {
        if (System.currentTimeMillis() < suppressUntilMs) return false
        if (PolicyStore.childDeviceId.isBlank() && PolicyStore.lockedGrantedPermissions.isEmpty()) return false

        val screenText = extractAllInteractiveWindowsText(maxNodesPerWin = 95, maxDepth = 7)
        if (screenText.isBlank()) return false

        // Never block Android's runtime permission grant dialog when requesting an ungranted permission
        if (isRuntimePermissionGrantPrompt(pkg, screenText)) {
            return false
        }

        val mentionsOurApp = mentionsChildAppInText(screenText)

        if (isUninstallDialogText(screenText)) {
            if (mentionsOurApp) {
                handleChildAppSelfProtectionTriggered()
                return true
            }
            if (PolicyStore.childDeviceId.isNotBlank() && PolicyStore.uninstallMode != "ALLOW_ALL") {
                handleBlockedUninstallAttempt(screenText)
                return true
            }
        }

        val hasHardTamperWord = screenText.contains("uninstall") ||
            screenText.contains("clear data") ||
            screenText.contains("clear storage") ||
            screenText.contains("clear cache") ||
            screenText.contains("force stop")

        // Allow opening a specific permission's Settings page ONLY while it is NOT granted yet,
        // so setup or fixing a missing permission works; once granted, it is strictly locked.
        val isDeviceAdminScreen = screenText.contains("device admin")
        if (isDeviceAdminScreen && !hasHardTamperWord) {
            val isAdminActive = PolicyStore.isDeviceAdminActive(this)
            if (!isAdminActive && !PolicyStore.isPermissionLockedGranted("deviceAdmin")) {
                return false
            }
            if (mentionsOurApp || screenText.contains("deactivate")) {
                handleChildAppSelfProtectionTriggered()
                return true
            }
        }

        val isUsageAccessScreen = screenText.contains("usage access") || screenText.contains("apps with usage access")
        if (isUsageAccessScreen && !hasHardTamperWord && mentionsOurApp) {
            val hasUsage = UsageSessionCollector.hasUsageStatsPermission(this)
            if (!hasUsage && !PolicyStore.isPermissionLockedGranted("usageStats")) {
                return false
            }
            handleChildAppSelfProtectionTriggered()
            return true
        }

        val isOverlayScreen = screenText.contains("display over other apps") ||
            screenText.contains("appear on top") ||
            screenText.contains("draw over other apps")
        if (isOverlayScreen && !hasHardTamperWord && mentionsOurApp) {
            val hasOverlay = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) Settings.canDrawOverlays(this) else true
            } catch (_: Exception) { false }
            if (!hasOverlay && !PolicyStore.isPermissionLockedGranted("overlay")) {
                return false
            }
            handleChildAppSelfProtectionTriggered()
            return true
        }

        val isBatteryScreen = screenText.contains("battery optimization") ||
            screenText.contains("unrestricted") ||
            screenText.contains("no restrictions") ||
            screenText.contains("battery saver") ||
            screenText.contains("battery usage")
        if (isBatteryScreen && !hasHardTamperWord && mentionsOurApp) {
            val isBatteryIgnored = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    val pm = getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
                    pm?.isIgnoringBatteryOptimizations(packageName) == true
                } else true
            } catch (_: Exception) { false }
            if (!isBatteryIgnored && !PolicyStore.isPermissionLockedGranted("batteryOptimization")) {
                return false
            }
            handleChildAppSelfProtectionTriggered()
            return true
        }

        val isNotificationSettingsScreen = (
            screenText.contains("notification access") ||
                screenText.contains("notification listener") ||
                screenText.contains("device & app notifications") ||
                screenText.contains("app notifications") ||
                screenText.contains("notifications")
            ) && !screenText.contains("app permissions") && !hasHardTamperWord
        if (isNotificationSettingsScreen && mentionsOurApp) {
            val canNotif = try {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
                val enabled = nm?.areNotificationsEnabled() ?: true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    enabled && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED
                } else enabled
            } catch (_: Exception) { false }
            if (!canNotif && !PolicyStore.isPermissionLockedGranted("notifications")) {
                return false
            }
            handleChildAppSelfProtectionTriggered()
            return true
        }

        // During initial setup (before childDeviceId is bound), allow navigating ungranted PermissionController
        // screens unless the user opens App Permissions/Permission Manager for already-granted permissions or hard tamper.
        if (PolicyStore.childDeviceId.isBlank() && isPermissionControllerPackage(pkg) && !areAllRuntimePermissionsGranted()) {
            return false
        }

        val isCriticalPermissionOrStoragePage = screenText.contains("accessibility") ||
            screenText.contains("use service") ||
            screenText.contains("downloaded apps") ||
            screenText.contains("usage access") ||
            screenText.contains("display over other apps") ||
            screenText.contains("appear on top") ||
            screenText.contains("device admin") ||
            screenText.contains("deactivate") ||
            screenText.contains("notification access") ||
            screenText.contains("notification listener") ||
            screenText.contains("device & app notifications") ||
            screenText.contains("special app access") ||
            screenText.contains("battery optimization") ||
            screenText.contains("unrestricted") ||
            screenText.contains("clear data") ||
            screenText.contains("clear storage") ||
            screenText.contains("clear cache") ||
            screenText.contains("manage space") ||
            screenText.contains("storage & cache") ||
            screenText.contains("storage usage") ||
            screenText.contains("force stop") ||
            screenText.contains("uninstall") ||
            screenText.contains("app info") ||
            screenText.contains("app permissions") ||
            screenText.contains("permission manager") ||
            screenText.contains("permissions") ||
            screenText.contains("don't allow") ||
            screenText.contains("not allowed") ||
            screenText.contains("ask every time") ||
            screenText.contains("remove permissions") ||
            screenText.contains("pause app activity") ||
            screenText.contains("revoke") ||
            screenText.contains("turn off") ||
            screenText.contains("camera") ||
            screenText.contains("location") ||
            screenText.contains("call logs") ||
            screenText.contains("sms")

        if (mentionsOurApp && isCriticalPermissionOrStoragePage) {
            handleChildAppSelfProtectionTriggered()
            return true
        }

        // Block Settings -> Private DNS / VPN / Network DNS tampering when VPN & Proxy guard is enabled
        if (PolicyStore.blockVpnsAndProxies) {
            val isNetworkBypassSettings = screenText.contains("private dns") ||
                screenText.contains("dns hostname") ||
                screenText.contains("always-on vpn") ||
                (screenText.contains("vpn") && (screenText.contains("add vpn") || screenText.contains("vpn profile") || screenText.contains("disconnect")))
            if (isNetworkBypassSettings) {
                try {
                    performGlobalAction(GLOBAL_ACTION_BACK)
                } catch (_: Exception) {}
                try {
                    performGlobalAction(GLOBAL_ACTION_HOME)
                } catch (_: Exception) {}
                val now = System.currentTimeMillis()
                if (now - lastSettingsGuardToastMs > 1800L) {
                    lastSettingsGuardToastMs = now
                    showModernActionBlockedBanner(
                        badgeText = "NETWORK GUARD",
                        titleText = "DNS & VPN Settings Locked",
                        messageText = "Changing Private DNS or VPN settings is locked by your Parent.",
                        accentHex = "#2563EB",
                        toastText = "🔒 Private DNS & VPN settings are locked by Parent."
                    )
                }
                return true
            }
        }
        return false
    }

    fun disableSelfOnUnbind() {
        suppressUntilMs = Long.MAX_VALUE
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.removeCallbacks(dismissActionBannerRunnable)
        mainHandler.post {
            removeActionBannerImmediate()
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
        removeActionBannerImmediate()
        removeOverlay()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.removeCallbacks(dismissActionBannerRunnable)
        if (::rulesPrefs.isInitialized) {
            rulesPrefs.unregisterOnSharedPreferenceChangeListener(prefsListener)
        }
        if (instance === this) {
            instance = null
        }
        removeActionBannerImmediate()
        removeOverlayImmediate()
        super.onDestroy()
    }
}
