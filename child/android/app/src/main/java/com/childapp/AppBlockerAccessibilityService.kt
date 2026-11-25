package com.childapp // Defines the app's package namespace

import android.accessibilityservice.AccessibilityService
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

class AppBlockerAccessibilityService : AccessibilityService() {

    // All standard Android package installers (AOSP, Google, Xiaomi, Samsung, Vivo, Oppo)
    private val installerPackages = setOf(
        "com.google.android.packageinstaller",
        "com.android.packageinstaller",
        "com.miui.packageinstaller",
        "com.samsung.android.packageinstaller",
        "com.vivo.appstore",
        "com.oppo.market",
        "com.android.vending" // Google Play Store
    )

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val packageName = event?.packageName?.toString() ?: return
        if (packageName == applicationContext.packageName) return

        val prefs = getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
        val blockedSet = prefs.getStringSet("blockedPackages", emptySet()) ?: emptySet()
        val tamperProtection = prefs.getBoolean("tamperProtection", true)
        val blockAppInstall = prefs.getBoolean("blockAppInstall", true)

        // 1. Block new app installations from Play Store, APK files, or third-party stores
        if (blockAppInstall && installerPackages.contains(packageName)) {
            blockAndGoHome("INSTALL_BLOCKED")
            return
        }

        // 2. Block restricted apps immediately
        if (blockedSet.contains(packageName)) {
            blockAndGoHome("APP_BLOCKED")
            return
        }

        // 3. Tamper Protection: Prevent child from opening App Info / Device Admin / Install Unknown Apps in Settings
        if (tamperProtection && packageName == "com.android.settings") {
            val className = event.className?.toString() ?: ""

            // Block "Install unknown apps" settings page completely if install blocking is on
            if (blockAppInstall && className.contains("ManageExternalSources", ignoreCase = true)) {
                performGlobalAction(GLOBAL_ACTION_BACK)
                return
            }

            // Allow opening DeviceAdminAdd ONLY when Device Admin is NOT active yet (so Step 5 can open)
            if (className.contains("DeviceAdminAdd", ignoreCase = true)) {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                val adminComp = ComponentName(this, MyDeviceAdminReceiver::class.java)
                if (!dpm.isAdminActive(adminComp)) {
                    return // Let the user activate Device Admin during setup!
                }
            }

            if (
                className.contains("InstalledAppDetails", ignoreCase = true) ||
                className.contains("DeviceAdminAdd", ignoreCase = true) ||
                className.contains("SubSettings", ignoreCase = true)
            ) {
                val rootNode = rootInActiveWindow
                val appLabel = applicationInfo.loadLabel(packageManager).toString()
                if (rootNode != null && containsAppReference(rootNode, appLabel)) {
                    performGlobalAction(GLOBAL_ACTION_BACK)
                }
            }
        }
    }

    private fun containsAppReference(
        node: android.view.accessibility.AccessibilityNodeInfo?,
        targetText: String
    ): Boolean {
        if (node == null) return false
        val text = node.text?.toString() ?: ""
        if (text.contains(targetText, ignoreCase = true)) return true

        for (i in 0 until node.childCount) {
            if (containsAppReference(node.getChild(i), targetText)) {
                return true
            }
        }
        return false
    }

    private fun blockAndGoHome(reason: String) {
        performGlobalAction(GLOBAL_ACTION_HOME)
        val lockIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("BLOCK_REASON", reason)
        }
        startActivity(lockIntent)
    }

    override fun onInterrupt() {}
}