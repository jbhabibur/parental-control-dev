package com.childapp

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import android.telecom.TelecomManager
import android.view.inputmethod.InputMethodManager

object CrashSafeAppFilter {

    // Core Android OS & OEM essential packages that must never be blocked
    // so Android UI, permission prompts, keyboards, calls, and home launchers never crash or lock out.
    private val exactSafePackages = setOf(
        "android",
        "com.android.systemui",
        "com.android.settings",
        "com.android.phone",
        "com.android.dialer",
        "com.android.server.telecom",
        "com.android.incallui",
        "com.miui.incallui",
        "com.google.android.dialer",
        "com.samsung.android.dialer",
        "com.samsung.android.incallui",
        "com.android.emergency",
        "com.google.android.apps.safetyhub",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller",
        "com.android.vpndialogs",
        "com.miui.securitycenter",
        "com.miui.home",
        "com.mi.android.globallauncher",
        "com.sec.android.app.launcher",
        "com.google.android.apps.nexuslauncher",
        "com.android.launcher",
        "com.android.launcher3",
        "com.oppo.launcher",
        "com.android.OPPO.Launcher",
        "com.bbk.launcher2",
        "com.vivo.launcher",
        "com.huawei.android.launcher",
        "com.oneplus.launcher",
        "com.transsion.hilauncher",
        "com.google.android.inputmethod.latin",
        "com.samsung.android.honeyboard",
        "ridmik.keyboard",
        "com.touchtype.swiftkey",
        "com.google.android.gms",
        "com.google.android.gsf",
        "com.google.android.webview",
        "com.android.webview",
        "com.google.android.photopicker",
        "com.android.photopicker",
        "com.google.android.providers.media.module"
    )

    private val backgroundSystemWindowPackages = setOf(
        "android",
        "com.android.systemui",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller",
        "com.android.vpndialogs",
        "com.transsion.smartpanel",
        "com.transsion.personalizedService.hios",
        "com.coloros.smartsidebar",
        "com.oplus.smartsidebar",
        "com.samsung.android.app.cocktailbarservice",
        "com.vivo.smartmultiwindow"
    )

    private fun isOemSidePanelPackage(packageName: String): Boolean {
        val lower = packageName.lowercase()
        return lower.contains("smartpanel") ||
            lower.contains("smartsidebar") ||
            lower.contains("cocktailbarservice") ||
            lower.contains("smartmultiwindow") ||
            lower.contains("personalizedservice.hios")
    }

    fun isHomeLauncher(context: Context, packageName: String?): Boolean {
        if (packageName.isNullOrEmpty()) return false
        if (
            packageName == "com.miui.home" ||
            packageName == "com.mi.android.globallauncher" ||
            packageName == "com.poco.launcher" ||
            packageName == "com.sec.android.app.launcher" ||
            packageName == "com.google.android.apps.nexuslauncher" ||
            packageName == "com.android.launcher" ||
            packageName == "com.android.launcher3" ||
            packageName == "com.oppo.launcher" ||
            packageName == "com.bbk.launcher2" ||
            packageName == "com.vivo.launcher" ||
            packageName == "com.huawei.android.launcher" ||
            packageName == "com.oneplus.launcher" ||
            packageName == "com.transsion.hioslauncher" ||
            packageName == "com.transsion.xoslauncher" ||
            packageName == "com.itel.launcher" ||
            packageName == "com.infinix.launcher" ||
            packageName == "com.tecno.launcher"
        ) {
            return true
        }
        return try {
            val pm = context.packageManager
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val defaultLauncher = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
                ?.activityInfo?.packageName
            if (defaultLauncher == packageName) return true

            val allLaunchers = pm.queryIntentActivities(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            allLaunchers.any { it.activityInfo?.packageName == packageName }
        } catch (_: Exception) {
            false
        }
    }

    fun isInputMethodPackage(context: Context, packageName: String?): Boolean {
        if (packageName.isNullOrEmpty()) return false
        val lower = packageName.lowercase()
        if (lower.contains("inputmethod") || lower.contains("keyboard") || lower.contains("honeyboard")) {
            return true
        }
        try {
            val defaultIme = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.DEFAULT_INPUT_METHOD
            )
            if (!defaultIme.isNullOrEmpty() && defaultIme.startsWith("$packageName/")) {
                return true
            }
        } catch (_: Exception) {
        }
        return try {
            val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.enabledInputMethodList?.any { it.packageName == packageName } == true
        } catch (_: Exception) {
            false
        }
    }

    private fun getDefaultDialerPackage(context: Context): String? = try {
        val tm = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
        tm?.defaultDialerPackage
    } catch (_: Exception) {
        null
    }

    /**
     * Packages like SystemUI or soft keyboards emit window state events on top of a running app
     * (e.g. volume bar, status bar, navigation bar, or keyboard). When our overlay is active,
     * those transient system windows must NOT dismiss the active block overlay.
     */
    fun isTransientSystemOverlayOrIme(context: Context, packageName: String?): Boolean {
        if (packageName.isNullOrEmpty()) return true
        if (packageName in backgroundSystemWindowPackages) return true
        if (packageName.lowercase().contains("systemui")) return true
        if (isOemSidePanelPackage(packageName)) return true
        if (isInputMethodPackage(context, packageName)) return true
        return false
    }

    /**
     * Returns true if the package is an essential Android OS / Launcher / Dialer / Settings /
     * Keyboard / ChildApp package that must never be blocked.
     */
    fun isCrashSafeApp(context: Context, packageName: String?): Boolean {
        if (packageName.isNullOrEmpty()) return true
        if (packageName == context.packageName) return true
        if (packageName in exactSafePackages) return true
        if (packageName in backgroundSystemWindowPackages) return true
        if (isOemSidePanelPackage(packageName)) return true
        if (packageName == getDefaultDialerPackage(context)) return true
        if (isHomeLauncher(context, packageName)) return true
        if (isInputMethodPackage(context, packageName)) return true

        val lower = packageName.lowercase()
        return lower == "android" ||
            lower.startsWith("com.android.providers.") ||
            lower.startsWith("com.android.internal.") ||
            lower.startsWith("com.qualcomm.") ||
            lower.startsWith("com.mediatek.") ||
            lower.contains("systemui") ||
            lower.contains("dialer") ||
            lower.contains("incallui") ||
            lower.contains("telecom") ||
            lower.contains("emergency") ||
            lower.contains("inputmethod") ||
            lower.contains("keyboard") ||
            lower.contains("permissioncontroller") ||
            lower.contains("photopicker") ||
            lower.contains("vpndialogs") ||
            lower.contains("cellbroadcastreceiver") ||
            lower.contains("ext.services") ||
            lower.contains("ext.shared")
    }
}
