package com.childapp

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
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
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

class AppBlockerAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: AppBlockerAccessibilityService? = null
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var titleView: TextView? = null
    private var subtitleView: TextView? = null
    private var currentBlockedPackage: String? = null
    private var activeForegroundPackage: String? = null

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
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        PolicyStore.reloadFromDisk(this)
        MonitorForegroundService.startIfNeeded(this)
        rulesPrefs = getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
        rulesPrefs.registerOnSharedPreferenceChangeListener(prefsListener)
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.postDelayed(watchdogRunnable, 1000L)
    }

    /**
     * Re-evaluates the current foreground app immediately whenever Parent updates
     * AlwaysAllowed, BlockedApps, AppLimits, or Global Lock in real time.
     * - If the foreground app was just unlocked/allowed by Parent -> dismisses the overlay immediately.
     * - If the foreground app was just blocked/locked by Parent -> displays the overlay immediately.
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
                // Parent unlocked or allowed this app -> immediately remove overlay!
                if (currentBlockedPackage == pkg || overlayView != null) {
                    removeOverlayImmediate()
                }
            } else {
                // Parent locked or blocked this app -> immediately show overlay!
                val label = resolveAppLabel(pkg)
                showOrUpdateOverlayOnMain(label, pkg, blockReason)
            }
        }
    }

    /**
     * Returns null if the package is allowed to run, or a human-readable block reason if it should be locked.
     * Enforces all 4 conditions via PolicyStore (0ms in-memory + disk synced):
     * 1. Crash-safe core system apps & AlwaysAllowed apps always run.
     * 2. AlwaysAllowed apps are never blocked (even if device is locked or downtime is active).
     * 3. App limits apply only to apps neither in AlwaysAllowed nor in Blocked.
     * 4. Offline-first native cache ("ParentalControlRules") defaults to blocking non-core apps initially.
     */
    private fun evaluateBlockReasonForPackage(pkg: String): String? {
        if (CrashSafeAppFilter.isCrashSafeApp(this, pkg)) {
            return null
        }

        PolicyStore.ensureInitialized(this)

        if (!PolicyStore.hasServerPolicy) {
            return "Blocked by default policy"
        }

        val alwaysAllowed = PolicyStore.alwaysAllowedPackages
        // Condition 1 & 2: AlwaysAllowed apps always run
        if (alwaysAllowed.contains(pkg)) {
            return null
        }

        // Global device lock from Parent
        if (PolicyStore.isDeviceLocked) {
            return "Device is currently locked by Parent"
        }

        // Explicitly blocked apps
        val blockedPackages = PolicyStore.blockedPackages
        if (blockedPackages.contains(pkg)) {
            return "This app is blocked by Parent"
        }

        // Condition 3: Check active App Limit / Downtime rules for standard allowed apps
        val limitViolation = checkAppLimitRules(pkg, alwaysAllowed, blockedPackages)
        if (limitViolation != null) {
            return limitViolation
        }

        val allowedPackages = PolicyStore.allowedPackages
        if (allowedPackages.contains(pkg)) {
            return null
        }

        // Newly installed or unlisted apps remain blocked by default until Parent allows
        return "This app is restricted by Parental Control"
    }

    private fun checkAppLimitRules(
        pkg: String,
        alwaysAllowed: Set<String>,
        blockedPackages: Set<String>
    ): String? {
        // Condition 3 guarantee: limits never apply to AlwaysAllowed or Blocked apps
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
                            return "Downtime active ($startStr - $endStr)"
                        }
                    }
                } else if (limitType == "INDIVIDUAL_TIME") {
                    val indObj = rule.optJSONObject("individualLimits")
                    val limitMins = indObj?.optInt(pkg, rule.optInt("totalMinutes", 60))
                        ?: rule.optInt("totalMinutes", 60)
                    val usedMins = usageMap.optInt(pkg, 0)
                    if (usedMins >= limitMins) {
                        return "Daily time limit reached (${limitMins}m)"
                    }
                } else if (limitType == "TOTAL_TIME") {
                    val totalLimitMins = rule.optInt("totalMinutes", 60)
                    var groupUsedMins = 0
                    for (tPkg in targetList) {
                        groupUsedMins += usageMap.optInt(tPkg, 0)
                    }
                    if (groupUsedMins >= totalLimitMins) {
                        return "Group daily time limit reached (${totalLimitMins}m)"
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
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
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString()
        if (pkg.isNullOrEmpty()) return
        val cls = event.className?.toString() ?: ""

        // 1. CRITICAL FIX FOR ZERO FLICKER:
        // When our own overlay window is added to WindowManager, Android fires a
        // TYPE_WINDOW_STATE_CHANGED event with pkg == "com.childapp" and cls == FrameLayout.
        // Only dismiss the overlay if the user actually opened our MainActivity.
        if (pkg == packageName) {
            if (cls.contains("MainActivity")) {
                activeForegroundPackage = pkg
                removeOverlay()
            }
            return
        }

        // 2. Ignore transient system windows (SystemUI, status bar, volume bar, keyboard, permission dialogs)
        // so they never cause an active block overlay to flicker or disappear.
        if (CrashSafeAppFilter.isTransientSystemOverlayOrIme(this, pkg)) {
            return
        }

        activeForegroundPackage = pkg

        // 3. When user navigates to the Home Launcher or a safe core app (Phone Dialer, Settings),
        // dismiss the overlay cleanly.
        if (CrashSafeAppFilter.isCrashSafeApp(this, pkg)) {
            removeOverlay()
            return
        }

        // 4. Brief suppression window right after user taps "Close & Go Home"
        if (System.currentTimeMillis() < suppressUntilMs) {
            return
        }

        val blockReason = evaluateBlockReasonForPackage(pkg)
        if (blockReason == null) {
            // App is allowed by Parent policy -> ensure no overlay is blocking it
            removeOverlay()
            return
        }

        // 5. If overlay is already showing for this exact blocked package, do nothing at all
        if (overlayView != null && currentBlockedPackage == pkg) {
            return
        }

        val label = resolveAppLabel(pkg)
        showOrUpdateOverlay(label, pkg, blockReason)
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            pkg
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

        // If overlay view is already attached to WindowManager, update text in-place (zero flicker)
        if (overlayView != null) {
            currentBlockedPackage = pkg
            titleView?.text = "$appName is Blocked"
            subtitleView?.text = "$reasonText ($pkg)"
            return
        }

        currentBlockedPackage = pkg
        val root = buildOverlayView(appName, pkg, reasonText)

        // Try TYPE_ACCESSIBILITY_OVERLAY first (zero latency inside AccessibilityService),
        // fallback to TYPE_APPLICATION_OVERLAY if needed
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
        } else {
            overlayView = null
            titleView = null
            subtitleView = null
            currentBlockedPackage = null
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

    private fun buildOverlayView(appName: String, pkg: String, reasonText: String): View {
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
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(28), dp(36), dp(28), dp(32))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1E293B"))
                cornerRadius = dp(24).toFloat()
                setStroke(dp(1), Color.parseColor("#334155"))
            }
        }

        val badgeIcon = TextView(this).apply {
            text = "🔒"
            textSize = 44f
            gravity = Gravity.CENTER
        }

        val title = TextView(this).apply {
            text = "$appName is Blocked"
            textSize = 22f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(8))
        }
        titleView = title

        val subtitle = TextView(this).apply {
            text = "$reasonText ($pkg)"
            textSize = 14f
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(28))
        }
        subtitleView = subtitle

        val closeBtn = Button(this).apply {
            text = "Close & Go Home"
            textSize = 16f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#EF4444"))
                cornerRadius = dp(14).toFloat()
            }
            setPadding(dp(24), dp(14), dp(24), dp(14))
            setOnClickListener {
                closeOverlayAndGoHome()
            }
        }

        card.addView(badgeIcon)
        card.addView(title)
        card.addView(subtitle)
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
        titleView = null
        subtitleView = null
        currentBlockedPackage = null
        try {
            wm?.removeViewImmediate(view)
        } catch (_: Exception) {
            try {
                wm?.removeView(view)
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
