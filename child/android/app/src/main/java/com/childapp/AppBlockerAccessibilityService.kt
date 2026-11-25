package com.childapp

import android.accessibilityservice.AccessibilityService
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.telecom.TelecomManager
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class AppBlockerAccessibilityService : AccessibilityService() {

    private val installerPackages = setOf(
        "com.android.vending",
        "com.google.android.packageinstaller",
        "com.android.packageinstaller",
        "com.miui.packageinstaller",
        "com.xiaomi.mipicks",
        "com.xiaomi.market",
        "com.sec.android.app.samsungapps",
        "com.samsung.android.packageinstaller",
        "com.oppo.market",
        "com.heytap.market",
        "com.vivo.appstore",
        "com.bbk.appstore"
    )

    private val tamperSettingsClasses = setOf(
        "InstalledAppDetails",
        "DeviceAdminAdd",
        "ManageExternalSources"
    )

    private val tamperActionKeywords = listOf(
        "uninstall",
        "deactivate",
        "force stop",
        "remove active admin"
    )

    private var lastForegroundPackage = ""
    private var lastBlockedPackage = ""
    private var cachedLauncherPackages: Set<String> = emptySet()

    private lateinit var rulesPrefs: SharedPreferences

    // Re-evaluate active foreground app whenever Parent policy changes in SharedPreferences
    private val rulesListener =
        SharedPreferences.OnSharedPreferenceChangeListener { prefs, key ->
            if (
                key == "alwaysAllowedPackages" ||
                key == "blockedPackages" ||
                key == "isDeviceLocked" ||
                key == "allowAppInstall" ||
                key == "allowUninstall" ||
                key == null
            ) {
                Log.d("AppBlocker", "Parent rules updated: $key")
                reevaluateForegroundPackage(prefs)
            }
        }

    override fun onServiceConnected() {
        super.onServiceConnected()

        lastForegroundPackage = ""
        lastBlockedPackage = ""
        cachedLauncherPackages = resolveLauncherPackages()

        rulesPrefs = getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)

        // Default initial policy: empty alwaysAllowedPackages means all non-exempt apps are blocked
        if (!rulesPrefs.contains("alwaysAllowedPackages")) {
            rulesPrefs.edit()
                .putStringSet("alwaysAllowedPackages", emptySet())
                .putBoolean("rulesInitialized", true)
                .apply()
        }

        rulesPrefs.registerOnSharedPreferenceChangeListener(rulesListener)
        startKeepAliveForegroundService()

        Log.d("AppBlocker", "Accessibility Service Connected successfully")
    }

    private fun startKeepAliveForegroundService() {
        try {
            val serviceIntent = Intent(this, MonitorForegroundService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(serviceIntent)
            } else {
                startService(serviceIntent)
            }
        } catch (e: Exception) {
            Log.e("AppBlocker", "Failed to start foreground service", e)
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            return
        }

        val packageName = event.packageName?.toString() ?: return
        val className = event.className?.toString() ?: ""

        // 1. Child app is always allowed
        if (packageName == applicationContext.packageName) {
            if (BlockOverlayManager.isShowing()) {
                return
            }
            lastForegroundPackage = packageName
            lastBlockedPackage = ""
            BlockOverlayManager.dismiss()
            return
        }

        // 2. Emergency, dialer, and core system packages are always allowed
        if (isEssentialSystemPackage(packageName)) {
            if (
                BlockOverlayManager.isShowing() &&
                (
                    packageName == "com.android.systemui" ||
                        packageName == "android" ||
                        packageName.contains("permissioncontroller") ||
                        packageName.contains("keyboard") ||
                        packageName.contains("inputmethod")
                    )
            ) {
                return
            }
            lastForegroundPackage = packageName
            lastBlockedPackage = ""
            BlockOverlayManager.dismiss()
            return
        }

        val prefs = getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
        val allowAppInstall = prefs.getBoolean("allowAppInstall", false)
        val allowUninstall = prefs.getBoolean("allowUninstall", false)
        val tamperProtection = prefs.getBoolean("tamperProtection", true)

        // 3. Settings & tamper protection
        if (isSettingsPackage(packageName)) {
            if (className.contains("Accessibility", ignoreCase = true)) {
                lastForegroundPackage = packageName
                lastBlockedPackage = ""
                BlockOverlayManager.dismiss()
                return
            }

            if (
                tamperProtection &&
                !allowUninstall &&
                handleSettingsTamperProtection(className)
            ) {
                lastForegroundPackage = packageName
                return
            }

            lastForegroundPackage = packageName
            lastBlockedPackage = ""
            BlockOverlayManager.dismiss()
            return
        }

        // 4. App installer protection
        if (installerPackages.contains(packageName)) {
            lastForegroundPackage = packageName
            if (!allowAppInstall) {
                blockAndShowOverlay(packageName, "INSTALL_BLOCKED")
            } else {
                lastBlockedPackage = ""
                BlockOverlayManager.dismiss()
            }
            return
        }

        // 5. Normal / AlwaysAllowed app evaluation
        lastForegroundPackage = packageName

        if (shouldBlockPackage(packageName, prefs)) {
            blockAndShowOverlay(packageName, "APP_BLOCKED")
        } else {
            if (
                lastBlockedPackage == packageName ||
                BlockOverlayManager.isShowingFor(packageName)
            ) {
                lastBlockedPackage = ""
                BlockOverlayManager.dismiss()
                Log.d("AppBlocker", "App allowed for package: $packageName")
            }
        }
    }

    // ------------------------------------------------
    // POLICY EVALUATION (DEFAULT BLOCKED EXCEPT EMERGENCY/DIALER & ALWAYS_ALLOWED)
    // ------------------------------------------------

    private fun shouldBlockPackage(
        packageName: String,
        prefs: SharedPreferences
    ): Boolean {
        // Child app is always allowed
        if (packageName == applicationContext.packageName) {
            return false
        }

        // Emergency, dialer, and core system apps are always allowed
        if (isEssentialSystemPackage(packageName)) {
            return false
        }

        // Parent-managed AlwaysAllowed list: always allowed (cannot be blocked here)
        val alwaysAllowed = prefs.getStringSet("alwaysAllowedPackages", emptySet()) ?: emptySet()
        if (alwaysAllowed.contains(packageName)) {
            return false
        }

        // If device is globally locked, block all non-exempt, non-AlwaysAllowed apps
        val isDeviceLocked = prefs.getBoolean("isDeviceLocked", false)
        if (isDeviceLocked) {
            return true
        }

        // If blockedPackages explicitly exists, respect it; otherwise default to blocked (true)
        val blockedSet = prefs.getStringSet("blockedPackages", null)
        return if (blockedSet != null) {
            blockedSet.contains(packageName)
        } else {
            true
        }
    }

    // ------------------------------------------------
    // RECHECK CURRENT FOREGROUND APP AFTER POLICY UPDATE
    // ------------------------------------------------

    private fun reevaluateForegroundPackage(prefs: SharedPreferences) {
        val packageName = lastForegroundPackage
        if (packageName.isEmpty()) return

        if (
            packageName == applicationContext.packageName ||
            isEssentialSystemPackage(packageName) ||
            isSettingsPackage(packageName)
        ) {
            return
        }

        if (installerPackages.contains(packageName)) {
            val allowInstall = prefs.getBoolean("allowAppInstall", false)
            if (!allowInstall) {
                blockAndShowOverlay(packageName, "INSTALL_BLOCKED")
            } else {
                lastBlockedPackage = ""
                BlockOverlayManager.dismiss()
            }
            return
        }

        if (shouldBlockPackage(packageName, prefs)) {
            blockAndShowOverlay(packageName, "APP_BLOCKED")
        } else {
            lastBlockedPackage = ""
            BlockOverlayManager.dismiss()
            Log.d("AppBlocker", "Parent allowed current app: $packageName")
        }
    }

    // ------------------------------------------------
    // EMERGENCY SYSTEM & DIALER APPLICATIONS
    // ------------------------------------------------

    private fun resolveLauncherPackages(): Set<String> {
        return try {
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
            }
            packageManager.queryIntentActivities(
                homeIntent,
                PackageManager.MATCH_DEFAULT_ONLY
            ).mapNotNull {
                it.activityInfo?.packageName
            }.toSet()
        } catch (e: Exception) {
            Log.e("AppBlocker", "Launcher resolution failed", e)
            emptySet()
        }
    }

    private fun isEssentialSystemPackage(packageName: String): Boolean {
        if (
            packageName == "com.android.systemui" ||
            packageName == "android" ||
            packageName.contains("permissioncontroller") ||
            packageName.contains("incallui")
        ) {
            return true
        }

        // Active input method / keyboard
        val currentIme = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.DEFAULT_INPUT_METHOD
        ) ?: ""

        if (
            currentIme.startsWith("$packageName/") ||
            packageName == "ridmik.keyboard" ||
            packageName.contains("keyboard") ||
            packageName.contains("inputmethod")
        ) {
            return true
        }

        // Home launchers
        if (
            cachedLauncherPackages.contains(packageName) ||
            packageName == "com.miui.home" ||
            packageName == "com.mi.android.globallauncher" ||
            packageName == "com.google.android.googlequicksearchbox" ||
            packageName == "com.sec.android.app.launcher" ||
            packageName == "com.android.launcher" ||
            packageName == "com.android.launcher3"
        ) {
            return true
        }

        // Default dialer & emergency call packages
        val telecomManager = getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
        if (telecomManager?.defaultDialerPackage == packageName) {
            return true
        }

        if (
            packageName == "com.android.phone" ||
            packageName == "com.android.dialer" ||
            packageName == "com.google.android.dialer" ||
            packageName == "com.samsung.android.dialer" ||
            packageName == "com.miui.incallui" ||
            packageName == "com.android.incallui" ||
            packageName == "com.android.server.telecom" ||
            packageName == "com.android.emergency" ||
            packageName == "com.google.android.apps.safetyhub" ||
            packageName == "com.android.contacts" ||
            packageName == "com.google.android.contacts"
        ) {
            return true
        }

        return false
    }

    // ------------------------------------------------
    // SETTINGS & TAMPER PROTECTION
    // ------------------------------------------------

    private fun isSettingsPackage(packageName: String): Boolean {
        return packageName == "com.android.settings" ||
            packageName == "com.miui.securitycenter" ||
            packageName == "com.samsung.android.lool"
    }

    private fun handleSettingsTamperProtection(className: String): Boolean {
        if (className.contains("DeviceAdminAdd", ignoreCase = true)) {
            val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val adminComp = ComponentName(this, MyDeviceAdminReceiver::class.java)
            if (!dpm.isAdminActive(adminComp)) {
                return false
            }
        }

        val isTargetSettingsScreen = tamperSettingsClasses.any {
            className.contains(it, ignoreCase = true)
        }

        val rootNode = rootInActiveWindow ?: return false
        val appLabel = applicationInfo.loadLabel(packageManager).toString()
        val hasChildAppReference = containsTextRecursive(rootNode, appLabel, 0)

        if (!hasChildAppReference) {
            return false
        }

        val hasTamperButton = tamperActionKeywords.any { keyword ->
            containsTextRecursive(rootNode, keyword, 0)
        }

        if (isTargetSettingsScreen || hasTamperButton) {
            BlockOverlayManager.show(
                this,
                applicationContext.packageName,
                appLabel,
                "UNINSTALL_BLOCKED"
            )
            return true
        }

        return false
    }

    private fun containsTextRecursive(
        node: AccessibilityNodeInfo?,
        targetText: String,
        depth: Int
    ): Boolean {
        if (node == null || depth > 12) {
            return false
        }

        val text = node.text?.toString() ?: ""
        val contentDesc = node.contentDescription?.toString() ?: ""

        if (
            text.contains(targetText, ignoreCase = true) ||
            contentDesc.contains(targetText, ignoreCase = true)
        ) {
            return true
        }

        for (i in 0 until node.childCount) {
            val child = node.getChild(i)
            if (containsTextRecursive(child, targetText, depth + 1)) {
                return true
            }
        }

        return false
    }

    private fun getReadableAppName(packageName: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (_: Exception) {
            packageName
        }
    }

    private fun blockAndShowOverlay(blockedPackage: String, reason: String) {
        if (
            blockedPackage == lastBlockedPackage &&
            BlockOverlayManager.isShowingFor(blockedPackage)
        ) {
            return
        }

        lastBlockedPackage = blockedPackage
        val appName = getReadableAppName(blockedPackage)

        Log.d("AppBlocker", "Blocking package: $blockedPackage ($appName), reason=$reason")
        BlockOverlayManager.show(this, blockedPackage, appName, reason)
    }

    override fun onInterrupt() {
        Log.w("AppBlocker", "Accessibility Service interrupted")
        lastBlockedPackage = ""
        lastForegroundPackage = ""
    }

    override fun onUnbind(intent: Intent?): Boolean {
        if (::rulesPrefs.isInitialized) {
            rulesPrefs.unregisterOnSharedPreferenceChangeListener(rulesListener)
        }
        Log.w("AppBlocker", "Accessibility Service unbound")
        BlockOverlayManager.dismiss()
        return super.onUnbind(intent)
    }
}