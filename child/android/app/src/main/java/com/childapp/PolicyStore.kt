package com.childapp

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thread-safe, zero-latency in-memory + disk policy store shared directly between
 * InstalledAppsModule, AppBlockerAccessibilityService, ChildDeviceAdminReceiver, and PackageAndBootReceiver.
 */
object PolicyStore {
    private const val PREFS_NAME = "ParentalControlRules"

    @Volatile
    private var initialized = false

    @Volatile
    var hasServerPolicy: Boolean = false
        private set

    @Volatile
    var isDeviceLocked: Boolean = false
        private set

    @Volatile
    var lockPin: String = ""

    @Volatile
    var onDeviceLockStateChanged: ((Boolean) -> Unit)? = null

    @Volatile
    var isInternetBlocked: Boolean = false

    @Volatile
    var preventGalleryDelete: Boolean = true
        private set

    @Volatile
    var allowAppInstall: Boolean = false
        private set

    @Volatile
    var allowUninstall: Boolean = false
        private set

    @Volatile
    var installMode: String = "BLOCK_ALL"
        private set

    @Volatile
    var installUnlockUntilMs: Long = 0L
        private set

    @Volatile
    var uninstallMode: String = "BLOCK_ALL"
        private set

    @Volatile
    var alwaysAllowedPackages: Set<String> = emptySet()
        private set

    @Volatile
    var blockedPackages: Set<String> = emptySet()
        private set

    @Volatile
    var allowedPackages: Set<String> = emptySet()
        private set

    @Volatile
    var temporaryUnlocks: Map<String, Long> = emptyMap()
        private set

    /**
     * Map of packageName -> expiration epoch ms for 10-minute approved APP_UNINSTALL window.
     */
    @Volatile
    var uninstallUnlocks: Map<String, Long> = emptyMap()
    var installUnlocks: Map<String, Long> = emptyMap()
        private set

    /**
     * Map of packageName -> latest APP_UNINSTALL request status
     * (PENDING | APPROVED | REJECTED | EXPIRED | COMPLETED)
     */
    @Volatile
    var uninstallRequestStatusByPkg: Map<String, String> = emptyMap()
        private set

    @Volatile
    var pendingRequestPackages: Set<String> = emptySet()
        private set

    @Volatile
    var rejectedRequestPackages: Set<String> = emptySet()
        private set

    @Volatile
    var appLimitRulesJson: String = "[]"
        private set

    @Volatile
    var todayUsageByPackageJson: String = "{}"
        private set

    @Volatile
    var todayUsageSecondsByPackageJson: String = "{}"
        private set

    @Volatile
    var todayUsageDate: String = ""
        private set

    @Volatile
    var serverBaseUrl: String = ""
        private set

    @Volatile
    var hasExplicitServerBaseUrl: Boolean = false
        private set

    @Volatile
    var childDeviceId: String = ""
        private set

    @Volatile
    var hardwareId: String = ""
        private set

    @Volatile
    var sessionToken: String = ""
        private set

    // Safe Browsing & PowerDNS state (synced from /api/safe-browsing/child-policy/:hwId)
    @Volatile
    var safeBrowsingFilterMode: String = "BLOCKLIST"
        private set

    @Volatile
    var externalBrowserProtection: Boolean = true
        private set

    @Volatile
    var blockExternalBrowsers: Boolean = false
        private set

    @Volatile
    var blockIncognitoAndDoh: Boolean = true
        private set

    @Volatile
    var blockVpnsAndProxies: Boolean = true
        private set

    @Volatile
    var blockedDomains: Set<String> = emptySet()
        private set

    @Volatile
    var allowedDomains: Set<String> = emptySet()
        private set

    @Volatile
    var categoryKeywords: Set<String> = emptySet()
        private set

    @Volatile
    var dotHostname: String = ""
        private set

    @Volatile
    var dohEndpoint: String = ""
        private set

    @Volatile
    var lockedGrantedPermissions: Set<String> = emptySet()
        private set

    fun getDefaultServerBaseUrl(context: Context): String {
        return try {
            context.applicationContext.getString(R.string.server_base_url)
                .ifBlank { "http://localhost:5000/api" }
        } catch (_: Exception) {
            "http://localhost:5000/api"
        }
    }

    fun getServerBaseUrl(context: Context): String {
        ensureInitialized(context)
        if (hasExplicitServerBaseUrl && serverBaseUrl.isNotBlank()) {
            return serverBaseUrl
        }
        val defaultUrl = getDefaultServerBaseUrl(context)
        return serverBaseUrl.ifBlank { defaultUrl }
    }

    @Synchronized
    fun ensureInitialized(context: Context) {
        if (initialized) return
        reloadFromDisk(context)
    }

    @Synchronized
    fun reloadFromDisk(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        hasServerPolicy = prefs.getBoolean("hasServerPolicy", false)
        isDeviceLocked = prefs.getBoolean("isDeviceLocked", false)
        lockPin = prefs.getString("lockPin", "") ?: ""
        isInternetBlocked = prefs.getBoolean("isInternetBlocked", false)
        preventGalleryDelete = prefs.getBoolean("preventGalleryDelete", true)
        allowAppInstall = prefs.getBoolean("allowAppInstall", false)
        allowUninstall = prefs.getBoolean("allowUninstall", false)
        installMode = prefs.getString("installMode", "BLOCK_ALL") ?: "BLOCK_ALL"
        installUnlockUntilMs = prefs.getLong("installUnlockUntilMs", 0L)
        uninstallMode = prefs.getString("uninstallMode", "BLOCK_ALL") ?: "BLOCK_ALL"

        alwaysAllowedPackages = readSetFromPrefs(prefs, "alwaysAllowedJson", "alwaysAllowedPackages")
        blockedPackages = readSetFromPrefs(prefs, "blockedJson", "blockedPackages")
            .filterNot { alwaysAllowedPackages.contains(it) }
            .toSet()

        val rawAllowed = readSetFromPrefs(prefs, "allowedJson", "allowedPackages")
            .toMutableSet()
        rawAllowed.addAll(alwaysAllowedPackages)
        allowedPackages = rawAllowed.toSet()

        temporaryUnlocks = readLongMapFromPrefs(prefs, "temporaryUnlocksJson")
        uninstallUnlocks = readLongMapFromPrefs(prefs, "uninstallUnlocksJson")
        installUnlocks = readLongMapFromPrefs(prefs, "installUnlocksJson")
        uninstallRequestStatusByPkg = readStringMapFromPrefs(prefs, "uninstallRequestStatusJson")
        pendingRequestPackages = readSetFromPrefs(prefs, "pendingRequestsJson", "pendingRequestPackages")
        rejectedRequestPackages = readSetFromPrefs(prefs, "rejectedRequestsJson", "rejectedRequestPackages")

        appLimitRulesJson = prefs.getString("appLimitRulesJson", "[]") ?: "[]"
        todayUsageDate = prefs.getString("todayUsageDate", "") ?: ""
        val currentDhaka = getCurrentDhakaDateKey()
        if (todayUsageDate == currentDhaka) {
            todayUsageByPackageJson = prefs.getString("todayUsageByPackageJson", "{}") ?: "{}"
            todayUsageSecondsByPackageJson = prefs.getString("todayUsageSecondsByPackageJson", "{}") ?: "{}"
        } else {
            todayUsageDate = currentDhaka
            todayUsageByPackageJson = "{}"
            todayUsageSecondsByPackageJson = "{}"
            prefs.edit()
                .putString("todayUsageDate", currentDhaka)
                .putString("todayUsageByPackageJson", "{}")
                .putString("todayUsageSecondsByPackageJson", "{}")
                .apply()
        }

        val defaultUrl = getDefaultServerBaseUrl(context)
        hasExplicitServerBaseUrl = prefs.getBoolean("hasExplicitServerBaseUrl", false)
        val savedUrl = prefs.getString("serverBaseUrl", "") ?: ""
        serverBaseUrl = when {
            hasExplicitServerBaseUrl && savedUrl.isNotBlank() -> savedUrl
            savedUrl.isNotBlank() && savedUrl != "http://localhost:5000/api" -> savedUrl
            else -> defaultUrl
        }
        childDeviceId = prefs.getString("childDeviceId", "") ?: ""
        hardwareId = prefs.getString("hardwareId", "") ?: ""
        sessionToken = prefs.getString("sessionToken", "") ?: ""

        safeBrowsingFilterMode = prefs.getString("safeBrowsingFilterMode", "BLOCKLIST") ?: "BLOCKLIST"
        externalBrowserProtection = prefs.getBoolean("externalBrowserProtection", true)
        blockExternalBrowsers = prefs.getBoolean("blockExternalBrowsers", false)
        blockIncognitoAndDoh = prefs.getBoolean("blockIncognitoAndDoh", true)
        blockVpnsAndProxies = prefs.getBoolean("blockVpnsAndProxies", true)
        blockedDomains = readSetFromPrefs(prefs, "blockedDomainsJson", "blockedDomains")
        allowedDomains = readSetFromPrefs(prefs, "allowedDomainsJson", "allowedDomains")
        categoryKeywords = readSetFromPrefs(prefs, "categoryKeywordsJson", "categoryKeywords")
        dotHostname = prefs.getString("dotHostname", "") ?: ""
        dohEndpoint = prefs.getString("dohEndpoint", "") ?: ""
        lockedGrantedPermissions = readSetFromPrefs(
            prefs,
            "lockedGrantedPermissionsJson",
            "lockedGrantedPermissions"
        )

        initialized = true
    }

    fun isDeviceOwner(context: Context): Boolean {
        return try {
            val dpm = context.applicationContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            dpm.isDeviceOwnerApp(context.applicationContext.packageName)
        } catch (_: Exception) {
            false
        }
    }

    fun isDeviceAdminActive(context: Context): Boolean {
        return try {
            val dpm = context.applicationContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = ChildDeviceAdminReceiver.getComponentName(context)
            dpm.isAdminActive(admin)
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Enforces official Android DevicePolicyManager.setUninstallBlocked(admin, packageName, blocked)
     * across all manageable apps when provisioned as Device Owner.
     *
     * Rules:
     * - Never indiscriminately applies uninstall restrictions to core system/emergency apps.
     * - Always keeps the Parental Control Child app itself ("com.childapp") protected.
     * - When uninstallMode == "ALLOW_ALL": unblocks all manageable apps.
     * - When uninstallMode == "APPROVAL_REQUIRED": unblocks ONLY packages with active uninstallUnlockUntil > now;
     *   all other manageable packages remain blocked from uninstallation.
     * - When uninstallMode == "BLOCK_ALL": blocks all manageable apps from uninstallation.
     */
    fun enforceUninstallProtection(context: Context) {
        try {
            ensureInitialized(context)
            val appCtx = context.applicationContext
            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (!dpm.isDeviceOwnerApp(appCtx.packageName)) return

            val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)

            // Always protect Parental Control Child app AND SafeBrowser from uninstall, Clear Storage, and Force Stop
            try {
                dpm.setUninstallBlocked(admin, appCtx.packageName, true)
                try {
                    dpm.setUninstallBlocked(admin, "com.safebrowser", true)
                } catch (_: Exception) {}
                // NOTE: DISALLOW_APPS_CONTROL is device-wide (blocks uninstall/clear-data/force-stop for ALL apps),
                // so it is applied below ONLY when uninstallMode != ALLOW_ALL. Both Child App and SafeBrowser stay
                // protected via setUserControlDisabledPackages (API 30+) + Accessibility self-guard.
                dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_SAFE_BOOT)
                dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_FACTORY_RESET)
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    val protectedPkgs = mutableListOf(appCtx.packageName)
                    val sbInstalled = try {
                        appCtx.packageManager.getPackageInfo("com.safebrowser", 0)
                        true
                    } catch (_: Exception) {
                        false
                    }
                    if (sbInstalled) {
                        protectedPkgs.add("com.safebrowser")
                    }
                    dpm.setUserControlDisabledPackages(admin, protectedPkgs)
                }
                // Lock critical runtime permissions to GRANTED so child cannot revoke them in Settings
                val lockedPermissions = mutableListOf(
                    android.Manifest.permission.ACCESS_FINE_LOCATION,
                    android.Manifest.permission.ACCESS_COARSE_LOCATION,
                    android.Manifest.permission.CAMERA,
                    android.Manifest.permission.RECORD_AUDIO,
                    android.Manifest.permission.READ_CALL_LOG,
                    android.Manifest.permission.READ_SMS,
                    android.Manifest.permission.READ_CONTACTS
                )
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    lockedPermissions.add(android.Manifest.permission.POST_NOTIFICATIONS)
                    lockedPermissions.add(android.Manifest.permission.READ_MEDIA_IMAGES)
                    lockedPermissions.add(android.Manifest.permission.READ_MEDIA_VIDEO)
                } else {
                    lockedPermissions.add(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                }
                for (perm in lockedPermissions) {
                    try {
                        dpm.setPermissionGrantState(
                            admin,
                            appCtx.packageName,
                            perm,
                            DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                        )
                    } catch (_: Exception) {
                    }
                }
                // Ensure Accessibility Service stays enabled when Device Owner
                try {
                    val expectedService = "${appCtx.packageName}/${AppBlockerAccessibilityService::class.java.name}"
                    val currentEnabled = android.provider.Settings.Secure.getString(
                        appCtx.contentResolver,
                        android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                    ) ?: ""
                    if (!currentEnabled.contains(expectedService) && !currentEnabled.contains("${appCtx.packageName}/.AppBlockerAccessibilityService")) {
                        val nextEnabled = if (currentEnabled.isBlank()) expectedService else "$currentEnabled:$expectedService"
                        dpm.setSecureSetting(
                            admin,
                            android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                            nextEnabled
                        )
                        dpm.setSecureSetting(
                            admin,
                            android.provider.Settings.Secure.ACCESSIBILITY_ENABLED,
                            "1"
                        )
                    }
                } catch (_: Exception) {
                }
                // Ensure NotificationListenerService stays enabled when Device Owner
                try {
                    val expectedNotifSvc = "${appCtx.packageName}/${ChildNotificationListenerService::class.java.name}"
                    val currentNotifs = android.provider.Settings.Secure.getString(
                        appCtx.contentResolver,
                        "enabled_notification_listeners"
                    ) ?: ""
                    if (!currentNotifs.contains(expectedNotifSvc) && !currentNotifs.contains("${appCtx.packageName}/.ChildNotificationListenerService")) {
                        val nextNotifs = if (currentNotifs.isBlank()) expectedNotifSvc else "$currentNotifs:$expectedNotifSvc"
                        dpm.setSecureSetting(
                            admin,
                            "enabled_notification_listeners",
                            nextNotifs
                        )
                    }
                } catch (_: Exception) {
                }
            } catch (_: Exception) {
            }

            // Apply OS user restrictions for App Installation based on installMode (Independent State 1)
            // When APPROVAL_REQUIRED has any active approved app in installUnlocks, clear OS restriction
            // so Play Store can install that specific app while AccessibilityService guards others.
            try {
                if (installMode == "ALLOW_ALL" || (installMode == "APPROVAL_REQUIRED" && hasAnyActiveInstallUnlock())) {
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_INSTALL_APPS)
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
                } else {
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_INSTALL_APPS)
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
                }

                // Apply OS user restrictions for App Uninstallation based on uninstallMode (Independent State 2)
                if (uninstallMode == "ALLOW_ALL" || (uninstallMode == "APPROVAL_REQUIRED" && hasAnyActiveUninstallUnlock())) {
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_UNINSTALL_APPS)
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_APPS_CONTROL)
                } else {
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_UNINSTALL_APPS)
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_APPS_CONTROL)
                }

                // Block configuring 3rd-party VPNs (e.g. WARP, Psiphon) when VPN/Proxy guard is active
                if (blockVpnsAndProxies) {
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_VPN)
                } else {
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_VPN)
                }
            } catch (_: Exception) {
            }

            val pm = appCtx.packageManager
            val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val launchableSet = pm.queryIntentActivities(launchIntent, 0)
                .mapNotNull { it.activityInfo?.packageName }
                .toSet()

            val installedApps = pm.getInstalledApplications(0)
            for (appInfo in installedApps) {
                val pkg = appInfo.packageName ?: continue
                if (pkg == appCtx.packageName) continue

                val isRawSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                    (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                val isLaunchable = launchableSet.contains(pkg)
                if (isRawSystem && !isLaunchable) continue

                // Never interfere with critical system/emergency packages
                if (CrashSafeAppFilter.isCrashSafeApp(appCtx, pkg)) {
                    continue
                }

                val shouldBlockUninstall = shouldPackageBeUninstallBlocked(pkg)
                try {
                    if (dpm.isUninstallBlocked(admin, pkg) != shouldBlockUninstall) {
                        dpm.setUninstallBlocked(admin, pkg, shouldBlockUninstall)
                    }
                } catch (_: Exception) {
                }
            }
        } catch (_: Exception) {
        }
    }

    /**
     * Releases all Device Owner protections, restrictions, and clears local policy state.
     * MUST only be invoked when Parent explicitly unbinds the child device.
     */
    @Synchronized
    fun releaseAllProtectionsOnUnbind(context: Context) {
        val appCtx = context.applicationContext
        try {
            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (dpm.isDeviceOwnerApp(appCtx.packageName)) {
                val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)
                try {
                    dpm.setUninstallBlocked(admin, appCtx.packageName, false)
                } catch (_: Exception) {}

                val restrictions = listOf(
                    android.os.UserManager.DISALLOW_APPS_CONTROL,
                    android.os.UserManager.DISALLOW_UNINSTALL_APPS,
                    android.os.UserManager.DISALLOW_INSTALL_APPS,
                    android.os.UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES,
                    android.os.UserManager.DISALLOW_SAFE_BOOT,
                    android.os.UserManager.DISALLOW_FACTORY_RESET,
                    android.os.UserManager.DISALLOW_CONFIG_WIFI,
                    android.os.UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS,
                    android.os.UserManager.DISALLOW_CONFIG_VPN
                )
                for (r in restrictions) {
                    try { dpm.clearUserRestriction(admin, r) } catch (_: Exception) {}
                }

                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    try { dpm.setUserControlDisabledPackages(admin, emptyList()) } catch (_: Exception) {}
                }

                try {
                    val pm = appCtx.packageManager
                    for (appInfo in pm.getInstalledApplications(0)) {
                        try {
                            dpm.setUninstallBlocked(admin, appInfo.packageName, false)
                        } catch (_: Exception) {}
                    }
                } catch (_: Exception) {}

                // Reset runtime permissions back to user-controllable DEFAULT state
                val lockedPermissions = mutableListOf(
                    android.Manifest.permission.ACCESS_FINE_LOCATION,
                    android.Manifest.permission.ACCESS_COARSE_LOCATION,
                    android.Manifest.permission.CAMERA,
                    android.Manifest.permission.RECORD_AUDIO,
                    android.Manifest.permission.READ_CALL_LOG,
                    android.Manifest.permission.READ_SMS,
                    android.Manifest.permission.READ_CONTACTS
                )
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    lockedPermissions.add(android.Manifest.permission.POST_NOTIFICATIONS)
                    lockedPermissions.add(android.Manifest.permission.READ_MEDIA_IMAGES)
                    lockedPermissions.add(android.Manifest.permission.READ_MEDIA_VIDEO)
                } else {
                    lockedPermissions.add(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                }
                for (perm in lockedPermissions) {
                    try {
                        dpm.setPermissionGrantState(
                            admin,
                            appCtx.packageName,
                            perm,
                            DevicePolicyManager.PERMISSION_GRANT_STATE_DEFAULT
                        )
                    } catch (_: Exception) {}
                }

                try {
                    @Suppress("DEPRECATION")
                    dpm.clearDeviceOwnerApp(appCtx.packageName)
                } catch (_: Exception) {}
                try {
                    dpm.removeActiveAdmin(admin)
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {
        }

        // Reset local cached policy state
        hasServerPolicy = false
        isDeviceLocked = false
        isInternetBlocked = false
        allowAppInstall = true
        allowUninstall = true
        installMode = "ALLOW_ALL"
        uninstallMode = "ALLOW_ALL"
        childDeviceId = ""
        serverBaseUrl = ""
        hasExplicitServerBaseUrl = false
        alwaysAllowedPackages = emptySet()
        blockedPackages = emptySet()
        allowedPackages = emptySet()
        temporaryUnlocks = emptyMap()
        uninstallUnlocks = emptyMap()
        installUnlocks = emptyMap()
        uninstallRequestStatusByPkg = emptyMap()
        pendingRequestPackages = emptySet()
        rejectedRequestPackages = emptySet()
        lockedGrantedPermissions = emptySet()
        appLimitRulesJson = "[]"

        try {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().clear().commit()
        } catch (_: Exception) {
        }

        // Stop foreground monitoring, VPN kill-switch & accessibility blocker and notify RN UI
        try {
            InternetBlockVpnService.stopBlocking(appCtx)
        } catch (_: Exception) {}
        try {
            appCtx.stopService(Intent(appCtx, MonitorForegroundService::class.java))
        } catch (_: Exception) {}
        try {
            AppBlockerAccessibilityService.instance?.disableSelfOnUnbind()
        } catch (_: Exception) {}
        try {
            val unbindIntent = Intent("com.childapp.ACTION_DEVICE_UNBOUND").apply {
                setPackage(appCtx.packageName)
            }
            appCtx.sendBroadcast(unbindIntent)
        } catch (_: Exception) {}
    }

    fun enforceUninstallProtectionForSinglePackage(context: Context, packageName: String) {
        try {
            ensureInitialized(context)
            val appCtx = context.applicationContext
            if (packageName == appCtx.packageName) return
            if (CrashSafeAppFilter.isCrashSafeApp(appCtx, packageName)) return

            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (!dpm.isDeviceOwnerApp(appCtx.packageName)) return
            val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)

            val shouldBlock = shouldPackageBeUninstallBlocked(packageName)
            dpm.setUninstallBlocked(admin, packageName, shouldBlock)
        } catch (_: Exception) {
        }
    }

    /**
     * Fallback protection when Device Owner is absent: if a new package is installed while
     * installMode != "ALLOW_ALL", immediately add it to blockedPackages so it cannot be opened.
     */
    @Synchronized
    fun markNewlyInstalledPackageBlocked(context: Context, packageName: String) {
        try {
            ensureInitialized(context)
            val appCtx = context.applicationContext
            if (packageName == appCtx.packageName) return
            if (CrashSafeAppFilter.isCrashSafeApp(appCtx, packageName)) return
            if (isInstallAllowedNow()) return
            val appLabel = try {
                val info = appCtx.packageManager.getApplicationInfo(packageName, 0)
                appCtx.packageManager.getApplicationLabel(info).toString()
            } catch (_: Exception) {
                null
            }
            if (isInstallAllowedForApp(packageName, appLabel)) {
                if (!allowedPackages.contains(packageName)) {
                    val updatedAllowed = allowedPackages.toMutableSet().apply { add(packageName) }
                    allowedPackages = updatedAllowed
                    appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString("allowedJson", setToJson(updatedAllowed))
                        .apply()
                }
                return
            }
            if (alwaysAllowedPackages.contains(packageName) || allowedPackages.contains(packageName)) return

            if (!blockedPackages.contains(packageName)) {
                val updated = blockedPackages.toMutableSet().apply { add(packageName) }
                blockedPackages = updated
                appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("blockedJson", setToJson(updated))
                    .apply()
            }
        } catch (_: Exception) {
        }
    }

    /**
     * Checks if any local 10-minute uninstall approvals have expired and immediately re-applies
     * DevicePolicyManager.setUninstallBlocked(admin, pkg, true) even if the device is offline.
     */
    @Synchronized
    fun checkAndExpireLocalUninstallUnlocks(context: Context) {
        ensureInitialized(context)
        val now = System.currentTimeMillis()
        var changed = false
        var installExpired = false
        var expiredPkgs: Set<String> = emptySet()

        if (installUnlockUntilMs in 1L..now) {
            installUnlockUntilMs = 0L
            installExpired = true
            changed = true
            try {
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putLong("installUnlockUntilMs", 0L)
                    .apply()
            } catch (_: Exception) {}
        }

        if (uninstallUnlocks.isNotEmpty()) {
            expiredPkgs = uninstallUnlocks.filterValues { it <= now }.keys
            if (expiredPkgs.isNotEmpty()) {
                val remainingUnlocks = uninstallUnlocks.filterValues { it > now }
                val updatedStatuses = uninstallRequestStatusByPkg.toMutableMap()
                for (pkg in expiredPkgs) {
                    if (updatedStatuses[pkg] == "APPROVED") {
                        updatedStatuses[pkg] = "EXPIRED"
                    }
                }
                uninstallUnlocks = remainingUnlocks
                uninstallRequestStatusByPkg = updatedStatuses.toMap()
                val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                prefs.edit()
                    .putString("uninstallUnlocksJson", longMapToJson(uninstallUnlocks))
                    .putString("uninstallRequestStatusJson", stringMapToJson(uninstallRequestStatusByPkg))
                    .commit()
                changed = true
            }
        }

        if (!changed) return

        if (installExpired) {
            enforceUninstallProtection(context)
        }
        for (pkg in expiredPkgs) {
            enforceUninstallProtectionForSinglePackage(context, pkg)
        }
    }

    @Synchronized
    fun onPackageVerifiedUninstalled(context: Context, packageName: String) {
        ensureInitialized(context)
        val nextUnlocks = uninstallUnlocks.toMutableMap().apply { remove(packageName) }
        val nextStatus = uninstallRequestStatusByPkg.toMutableMap().apply {
            put(packageName, "COMPLETED")
        }
        uninstallUnlocks = nextUnlocks.toMap()
        uninstallRequestStatusByPkg = nextStatus.toMap()

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("uninstallUnlocksJson", longMapToJson(uninstallUnlocks))
            .putString("uninstallRequestStatusJson", stringMapToJson(uninstallRequestStatusByPkg))
            .commit()
    }

    fun shouldPackageBeUninstallBlocked(pkg: String): Boolean {
        if ((pkg == "com.childapp" || pkg == "com.safebrowser") && hasServerPolicy && childDeviceId.isNotBlank()) {
            return true
        }
        return uninstallMode != "ALLOW_ALL"
    }

    fun isUninstallUnlockedNow(pkg: String): Boolean {
        if ((pkg == "com.childapp" || pkg == "com.safebrowser") && hasServerPolicy && childDeviceId.isNotBlank()) {
            return false
        }
        if (uninstallMode == "ALLOW_ALL") return true
        if (uninstallMode == "APPROVAL_REQUIRED") {
            return isTimestampActive(uninstallUnlocks[pkg])
        }
        return false
    }

    @Synchronized
    fun saveDeviceCredentials(
        context: Context,
        baseUrl: String,
        deviceId: String,
        hwId: String,
        token: String
    ) {
        ensureInitialized(context)
        if (baseUrl.isNotBlank()) {
            serverBaseUrl = baseUrl.trimEnd('/')
            hasExplicitServerBaseUrl = true
        }
        if (deviceId.isNotBlank()) childDeviceId = deviceId
        if (hwId.isNotBlank()) hardwareId = hwId
        if (token.isNotBlank()) sessionToken = token

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("serverBaseUrl", serverBaseUrl)
            .putBoolean("hasExplicitServerBaseUrl", hasExplicitServerBaseUrl)
            .putString("childDeviceId", childDeviceId)
            .putString("hardwareId", hardwareId)
            .putString("sessionToken", sessionToken)
            .commit()
    }

    @Synchronized
    fun updatePolicy(
        context: Context,
        isLocked: Boolean,
        allowInstall: Boolean,
        allowUninst: Boolean,
        instMode: String = "BLOCK_ALL",
        uninstMode: String = "BLOCK_ALL",
        instUnlockUntilMs: Long = installUnlockUntilMs,
        alwaysAllowed: Set<String>,
        blocked: Set<String>,
        allowed: Set<String>,
        rulesJson: String,
        tempUnlocksJson: String = "{}",
        uninstUnlocksJson: String = "{}",
        instUnlocksJson: String = "{}",
        uninstStatusesJson: String = "{}",
        pendingReqs: Set<String>? = null,
        rejectedReqs: Set<String>? = null
    ) {
        val cleanAlways = alwaysAllowed.filter { it.isNotBlank() }.toSet()
        val parsedTempUnlocks = parseLongMapJson(tempUnlocksJson)
            .filterKeys { !cleanAlways.contains(it) }
        val parsedUninstallUnlocks = parseLongMapJson(uninstUnlocksJson)
        val parsedInstallUnlocks = parseLongMapJson(instUnlocksJson)
        val nowMs = System.currentTimeMillis()
        val mergedInstallUnlocks = parsedInstallUnlocks.toMutableMap()
        for ((k, untilMs) in installUnlocks) {
            if (untilMs > nowMs) {
                mergedInstallUnlocks[k] = maxOf(mergedInstallUnlocks[k] ?: 0L, untilMs)
            }
        }
        val mergedUninstallUnlocks = parsedUninstallUnlocks.toMutableMap()
        for ((k, untilMs) in uninstallUnlocks) {
            if (untilMs > nowMs) {
                mergedUninstallUnlocks[k] = maxOf(mergedUninstallUnlocks[k] ?: 0L, untilMs)
            }
        }
        val parsedUninstallStatuses = parseStringMapJson(uninstStatusesJson)

        val cleanBlocked = (blocked + parsedTempUnlocks.keys)
            .filter { it.isNotBlank() && !cleanAlways.contains(it) }
            .toSet()

        val cleanAllowed = (allowed.filter { it.isNotBlank() } + cleanAlways).toSet()

        val nextPending = if (pendingReqs != null) {
            pendingReqs.filter {
                it.isNotBlank() &&
                    !cleanAlways.contains(it) &&
                    !isTimestampActive(parsedTempUnlocks[it])
            }.toSet()
        } else {
            pendingRequestPackages.filterNot { pkg ->
                cleanAlways.contains(pkg) || isTimestampActive(parsedTempUnlocks[pkg])
            }.toSet()
        }

        val nextRejected = if (rejectedReqs != null) {
            rejectedReqs.filter {
                it.isNotBlank() &&
                    !cleanAlways.contains(it) &&
                    !isTimestampActive(parsedTempUnlocks[it]) &&
                    !nextPending.contains(it)
            }.toSet()
        } else {
            rejectedRequestPackages.filterNot { pkg ->
                cleanAlways.contains(pkg) ||
                    isTimestampActive(parsedTempUnlocks[pkg]) ||
                    nextPending.contains(pkg)
            }.toSet()
        }

        val normInst = when (instMode) {
            "ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL" -> instMode
            else -> if (allowInstall) "ALLOW_ALL" else "BLOCK_ALL"
        }
        val normUninst = when (uninstMode) {
            "ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL" -> uninstMode
            else -> if (allowUninst) "ALLOW_ALL" else "BLOCK_ALL"
        }
        hasServerPolicy = true
        isDeviceLocked = isLocked
        allowAppInstall = normInst == "ALLOW_ALL"
        allowUninstall = normUninst == "ALLOW_ALL"
        installMode = normInst
        installUnlockUntilMs = if (normInst == "APPROVAL_REQUIRED") instUnlockUntilMs else 0L
        uninstallMode = normUninst
        alwaysAllowedPackages = cleanAlways
        blockedPackages = cleanBlocked
        allowedPackages = cleanAllowed
        temporaryUnlocks = parsedTempUnlocks
        uninstallUnlocks = mergedUninstallUnlocks
        installUnlocks = mergedInstallUnlocks
        if (parsedUninstallStatuses.isNotEmpty()) {
            uninstallRequestStatusByPkg = parsedUninstallStatuses
        }
        pendingRequestPackages = nextPending
        rejectedRequestPackages = nextRejected
        appLimitRulesJson = rulesJson.ifBlank { "[]" }
        initialized = true

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean("hasServerPolicy", true)
            .putBoolean("isDeviceLocked", isLocked)
            .putBoolean("allowAppInstall", allowInstall)
            .putBoolean("allowUninstall", allowUninst)
            .putString("installMode", installMode)
            .putLong("installUnlockUntilMs", installUnlockUntilMs)
            .putString("uninstallMode", uninstallMode)
            .putString("alwaysAllowedJson", setToJson(cleanAlways))
            .putString("blockedJson", setToJson(cleanBlocked))
            .putString("allowedJson", setToJson(cleanAllowed))
            .putString("temporaryUnlocksJson", longMapToJson(parsedTempUnlocks))
            .putString("uninstallUnlocksJson", longMapToJson(mergedUninstallUnlocks))
            .putString("installUnlocksJson", longMapToJson(mergedInstallUnlocks))
            .putString("uninstallRequestStatusJson", stringMapToJson(uninstallRequestStatusByPkg))
            .putString("pendingRequestsJson", setToJson(nextPending))
            .putString("rejectedRequestsJson", setToJson(nextRejected))
            .putStringSet("alwaysAllowedPackages", HashSet(cleanAlways))
            .putStringSet("blockedPackages", HashSet(cleanBlocked))
            .putStringSet("allowedPackages", HashSet(cleanAllowed))
            .putString("appLimitRulesJson", appLimitRulesJson)
            .putLong("updatedAtMs", System.currentTimeMillis())
            .commit()

        enforceUninstallProtection(context)
    }

    fun unlockLocallyWithPin(context: Context) {
        isDeviceLocked = false
        try {
            context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean("isDeviceLocked", false)
                .apply()
        } catch (_: Exception) {}
        try {
            onDeviceLockStateChanged?.invoke(false)
        } catch (_: Exception) {}
    }

    /**
     * Applies Parent's instant Screen ON/OFF (lock) and Internet ON/OFF controls.
     */
    @Synchronized
    fun applyRemoteDeviceControls(
        context: Context,
        locked: Boolean,
        internetBlocked: Boolean,
        screenAction: String?,
        pin: String? = null
    ) {
        val appCtx = context.applicationContext
        val wasLocked = isDeviceLocked
        isDeviceLocked = locked
        isInternetBlocked = internetBlocked
        if (!pin.isNullOrBlank()) {
            lockPin = pin.trim()
        }

        try {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val editor = prefs.edit()
                .putBoolean("isDeviceLocked", locked)
                .putBoolean("isInternetBlocked", internetBlocked)
            if (!pin.isNullOrBlank()) {
                editor.putString("lockPin", lockPin)
            }
            editor.commit()
        } catch (_: Exception) {}

        try {
            onDeviceLockStateChanged?.invoke(locked)
        } catch (_: Exception) {}

        // 1. Screen OFF / Lock or Screen ON / Wake
        try {
            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)
            val isOwner = dpm.isDeviceOwnerApp(appCtx.packageName)
            val isAdmin = dpm.isAdminActive(admin)
            if (locked || screenAction == "OFF") {
                if (isOwner || isAdmin) {
                    dpm.lockNow()
                }
            } else if ((!locked && wasLocked) || screenAction == "ON") {
                val pm = appCtx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                @Suppress("DEPRECATION")
                val wl = pm.newWakeLock(
                    android.os.PowerManager.FULL_WAKE_LOCK or
                        android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP or
                        android.os.PowerManager.ON_AFTER_RELEASE,
                    "ParentalControl:ScreenWakeLock"
                )
                wl.acquire(3000L)
                try {
                    val wakeIntent = Intent(appCtx, ScreenWakeActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                    appCtx.startActivity(wakeIntent)
                } catch (_: Exception) {
                }
            }
        } catch (_: Exception) {}

        // 2. Internet ON/OFF via Local VPN Sinkhole + Network Settings restriction
        try {
            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (dpm.isDeviceOwnerApp(appCtx.packageName)) {
                val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)
                if (internetBlocked) {
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_WIFI)
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS)
                } else {
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_WIFI)
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS)
                }
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                    try {
                        dpm.setAlwaysOnVpnPackage(
                            admin,
                            if (internetBlocked) appCtx.packageName else null,
                            false
                        )
                    } catch (_: Exception) {
                    }
                }
            }
            if (internetBlocked) {
                InternetBlockVpnService.startBlocking(appCtx)
            } else {
                InternetBlockVpnService.stopBlocking(appCtx)
            }
        } catch (_: Exception) {}

        try {
            AppBlockerAccessibilityService.instance?.reevaluateActiveForegroundApp()
        } catch (_: Exception) {}
    }

    fun applyServerPolicyJson(context: Context, data: JSONObject) {
        val alwaysSet = jsonArrayToSet(data.optJSONArray("alwaysAllowedPackages"))
        val blockedSet = jsonArrayToSet(data.optJSONArray("blockedPackages"))
        val allowedSet = jsonArrayToSet(data.optJSONArray("allowedPackages"))
        val pendingSet = if (data.has("pendingRequestPackages")) {
            jsonArrayToSet(data.optJSONArray("pendingRequestPackages"))
        } else {
            null
        }
        val rejectedSet = if (data.has("rejectedRequestPackages")) {
            jsonArrayToSet(data.optJSONArray("rejectedRequestPackages"))
        } else {
            null
        }
        val tempUnlocksStr = data.optJSONObject("temporaryUnlocks")?.toString() ?: "{}"
        val uninstUnlocksStr = data.optJSONObject("uninstallUnlocks")?.toString() ?: "{}"
        val instUnlocksStr = data.optJSONObject("installUnlocks")?.toString() ?: "{}"
        val uninstStatusesStr = data.optJSONObject("uninstallRequestStatusByPkg")?.toString() ?: "{}"
        val rulesStr = data.optJSONArray("appLimitRules")?.toString() ?: appLimitRulesJson

        val devId = data.optString("deviceId", "")
        val hwId = data.optString("hardwareId", "")
        if (devId.isNotBlank() || hwId.isNotBlank()) {
            saveDeviceCredentials(context, serverBaseUrl, devId, hwId, sessionToken)
        }

        val remoteInstallUnlockUntilMs = data.optLong("installUnlockUntilMs", 0L)
        installUnlockUntilMs = remoteInstallUnlockUntilMs
        val remotePin = data.optString("lockPin", "").takeIf { it.isNotBlank() && it != "null" }
        if (remotePin != null) {
            lockPin = remotePin
        }
        try {
            val ed = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putLong("installUnlockUntilMs", remoteInstallUnlockUntilMs)
            if (remotePin != null) ed.putString("lockPin", remotePin)
            ed.apply()
        } catch (_: Exception) {}

        val remoteLocked = data.optBoolean("isLocked", false)
        val remoteInternetBlocked = data.optBoolean("isInternetBlocked", false)
        val remotePreventGalleryDelete = data.optBoolean("preventGalleryDelete", true)
        preventGalleryDelete = remotePreventGalleryDelete
        try {
            context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean("preventGalleryDelete", remotePreventGalleryDelete)
                .apply()
        } catch (_: Exception) {}

        val pendingDeleteArr = data.optJSONArray("pendingDeleteGalleryIds")
        if (pendingDeleteArr != null && pendingDeleteArr.length() > 0) {
            val ids = mutableListOf<String>()
            for (i in 0 until pendingDeleteArr.length()) {
                val id = pendingDeleteArr.optString(i, "")
                if (id.isNotBlank()) ids.add(id)
            }
            if (ids.isNotEmpty()) {
                UsageSessionCollector.deleteGalleryPhotosByIds(context.applicationContext, ids)
            }
        }

        if (remoteLocked != isDeviceLocked || remoteInternetBlocked != isInternetBlocked) {
            applyRemoteDeviceControls(
                context,
                remoteLocked,
                remoteInternetBlocked,
                null
            )
        }

        updatePolicy(
            context = context,
            isLocked = data.optBoolean("isLocked", false),
            allowInstall = data.optBoolean("allowAppInstall", false),
            allowUninst = data.optBoolean("allowUninstall", false),
            instMode = data.optString("installMode", installMode),
            uninstMode = data.optString("uninstallMode", uninstallMode),
            instUnlockUntilMs = remoteInstallUnlockUntilMs,
            alwaysAllowed = alwaysSet,
            blocked = blockedSet,
            allowed = allowedSet,
            rulesJson = rulesStr,
            tempUnlocksJson = tempUnlocksStr,
            uninstUnlocksJson = uninstUnlocksStr,
            instUnlocksJson = instUnlocksStr,
            uninstStatusesJson = uninstStatusesStr,
            pendingReqs = pendingSet,
            rejectedReqs = rejectedSet
        )
    }

    private fun jsonArrayToSet(arr: JSONArray?): Set<String> {
        if (arr == null) return emptySet()
        val set = mutableSetOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i)
            if (!s.isNullOrBlank()) set.add(s)
        }
        return set
    }

    fun hasAnyActiveInstallUnlock(): Boolean {
        if (isTimestampActive(installUnlockUntilMs)) return true
        return installUnlocks.values.any { isTimestampActive(it) }
    }

    fun hasAnyActiveUninstallUnlock(): Boolean {
        return uninstallUnlocks.values.any { isTimestampActive(it) }
    }

    fun isInstallAllowedNow(): Boolean {
        if (installMode == "ALLOW_ALL") return true
        return installMode == "APPROVAL_REQUIRED" && isTimestampActive(installUnlockUntilMs)
    }

    fun isInstallAllowedForApp(
        pkg: String? = null,
        appName: String? = null,
        screenText: String? = null
    ): Boolean {
        if (installMode == "ALLOW_ALL") return true
        if (installMode != "APPROVAL_REQUIRED") return false
        if (isTimestampActive(installUnlockUntilMs)) return true
        // Package name is the unique identity; fall back to exact appName only if this package
        // was approved by label (e.g. before a PackageInstaller session existed).
        if (!pkg.isNullOrBlank() && pkg != "com.android.vending") {
            if (isTimestampActive(installUnlocks[pkg])) return true
            if (installUnlocks.containsKey(pkg)) return false
        }
        val cleanName = appName?.trim()?.lowercase(java.util.Locale.US)
        if (!cleanName.isNullOrBlank() && isTimestampActive(installUnlocks[cleanName])) {
            return true
        }
        if (!pkg.isNullOrBlank() && pkg != "com.android.vending") {
            return false
        }
        val screenLower = screenText?.lowercase(java.util.Locale.US) ?: ""
        for ((key, untilMs) in installUnlocks) {
            if (key.length >= 3 && isTimestampActive(untilMs)) {
                // Strict per-app: exact name only (no "Facebook" -> "Facebook Lite" leakage).
                if (!cleanName.isNullOrBlank() && cleanName == key) {
                    return true
                }
                // Screen-text fallback only when the app label could not be resolved.
                if (cleanName.isNullOrBlank() && screenLower.isNotBlank() && screenLower.contains(key)) {
                    return true
                }
            }
        }
        return false
    }

    fun isUninstallAllowedNow(pkg: String? = null): Boolean {
        if (uninstallMode == "ALLOW_ALL") return true
        if (uninstallMode == "APPROVAL_REQUIRED" && !pkg.isNullOrBlank()) {
            return isUninstallUnlockedNow(pkg)
        }
        return false
    }

    fun isTemporarilyUnlockedNow(pkg: String): Boolean {
        val untilMs = temporaryUnlocks[pkg] ?: return false
        return isTimestampActive(untilMs)
    }

    private fun isTimestampActive(untilMs: Long?): Boolean {
        return untilMs != null && untilMs > System.currentTimeMillis()
    }

    /**
     * Zero-downtime mode update triggered directly by child:protection_modes socket push
     * (same pattern as applyRemoteDeviceControls for Instant Lock).
     */
    @Synchronized
    fun applyProtectionModesImmediate(
        context: Context,
        instMode: String,
        uninstMode: String
    ) {
        ensureInitialized(context)
        val normInst = when (instMode) {
            "ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL" -> instMode
            else -> "BLOCK_ALL"
        }
        val normUninst = when (uninstMode) {
            "ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL" -> uninstMode
            else -> "BLOCK_ALL"
        }
        val prevInst = installMode
        val prevUninst = uninstallMode

        hasServerPolicy = true
        installMode = normInst
        uninstallMode = normUninst
        allowAppInstall = normInst == "ALLOW_ALL"
        allowUninstall = normUninst == "ALLOW_ALL"

        if (normInst != "APPROVAL_REQUIRED") {
            installUnlockUntilMs = 0L
        }

        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean("hasServerPolicy", true)
            .putString("installMode", installMode)
            .putString("uninstallMode", uninstallMode)
            .putBoolean("allowAppInstall", allowAppInstall)
            .putBoolean("allowUninstall", allowUninstall)
            .putLong("installUnlockUntilMs", installUnlockUntilMs)
            .apply()

        if (prevInst != normInst || prevUninst != normUninst) {
            AppBlockerAccessibilityService.instance?.showPolicyModeChangeToast(normInst, normUninst)
        }
        enforceUninstallProtection(context)
    }

    /**
     * Zero-downtime per-app install/uninstall approval update triggered directly by child:install_approval socket push.
     */
    @Synchronized
    fun applyInstallApprovalImmediate(
        context: Context,
        type: String,
        packageName: String?,
        appName: String?,
        expiresAtMs: Long,
        status: String
    ) {
        ensureInitialized(context)
        val cleanPkg = packageName?.trim()?.takeIf { it.isNotBlank() && it != "com.android.vending" }
        val cleanName = appName?.trim()?.lowercase(java.util.Locale.US)?.takeIf { it.isNotBlank() }
        val keys = listOfNotNull(cleanPkg, cleanName)
        if (keys.isEmpty()) return

        val isInstall = type == "APP_INSTALL"
        if (status == "APPROVED" && expiresAtMs > System.currentTimeMillis()) {
            if (isInstall) {
                val nextInst = installUnlocks.toMutableMap()
                for (k in keys) {
                    nextInst[k] = expiresAtMs
                }
                installUnlocks = nextInst
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("installUnlocksJson", longMapToJson(installUnlocks))
                    .apply()
                if (!cleanPkg.isNullOrBlank()) {
                    AppBlockerAccessibilityService.instance?.armAutoInstallForApprovedPackage(cleanPkg)
                }
            } else {
                val nextUninst = uninstallUnlocks.toMutableMap()
                for (k in keys) {
                    nextUninst[k] = expiresAtMs
                }
                uninstallUnlocks = nextUninst
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("uninstallUnlocksJson", longMapToJson(uninstallUnlocks))
                    .apply()
                if (!cleanPkg.isNullOrBlank()) {
                    enforceUninstallProtectionForSinglePackage(context.applicationContext, cleanPkg)
                    AppBlockerAccessibilityService.instance?.launchApprovedUninstallDialog(cleanPkg)
                }
            }
        } else if (status == "REJECTED" || status == "EXPIRED") {
            val nextUnlocks = (if (isInstall) installUnlocks else uninstallUnlocks).toMutableMap()
            for (k in keys) {
                nextUnlocks.remove(k)
            }
            if (isInstall) {
                installUnlocks = nextUnlocks
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("installUnlocksJson", longMapToJson(installUnlocks))
                    .apply()
            } else {
                uninstallUnlocks = nextUnlocks
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("uninstallUnlocksJson", longMapToJson(uninstallUnlocks))
                    .apply()
            }
        }
    }

    fun hasPendingRequest(pkg: String): Boolean {
        return pendingRequestPackages.contains(pkg)
    }

    fun hasRejectedRequest(pkg: String): Boolean {
        return rejectedRequestPackages.contains(pkg)
    }

    @Synchronized
    fun markRequestPending(context: Context, pkg: String) {
        ensureInitialized(context)
        val updatedPending = pendingRequestPackages.toMutableSet().apply { add(pkg) }
        val updatedRejected = rejectedRequestPackages.toMutableSet().apply { remove(pkg) }
        pendingRequestPackages = updatedPending.toSet()
        rejectedRequestPackages = updatedRejected.toSet()

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("pendingRequestsJson", setToJson(pendingRequestPackages))
            .putString("rejectedRequestsJson", setToJson(rejectedRequestPackages))
            .commit()
    }

    @Synchronized
    fun markRequestRejected(context: Context, pkg: String) {
        ensureInitialized(context)
        val updatedPending = pendingRequestPackages.toMutableSet().apply { remove(pkg) }
        val updatedRejected = rejectedRequestPackages.toMutableSet().apply { add(pkg) }
        pendingRequestPackages = updatedPending.toSet()
        rejectedRequestPackages = updatedRejected.toSet()

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("pendingRequestsJson", setToJson(pendingRequestPackages))
            .putString("rejectedRequestsJson", setToJson(rejectedRequestPackages))
            .commit()
    }

    @Synchronized
    fun clearRequestStatesForPackage(context: Context, pkg: String) {
        ensureInitialized(context)
        val updatedPending = pendingRequestPackages.toMutableSet().apply { remove(pkg) }
        val updatedRejected = rejectedRequestPackages.toMutableSet().apply { remove(pkg) }
        pendingRequestPackages = updatedPending.toSet()
        rejectedRequestPackages = updatedRejected.toSet()

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("pendingRequestsJson", setToJson(pendingRequestPackages))
            .putString("rejectedRequestsJson", setToJson(rejectedRequestPackages))
            .commit()
    }

    @Synchronized
    fun applySafeBrowsingJson(context: Context, data: JSONObject) {
        val cfg = data.optJSONObject("config")
        val extProt = cfg?.optBoolean("externalBrowserProtection", true) ?: true
        val blkExt = cfg?.optBoolean("blockExternalBrowsers", false) ?: false
        val blkIncog = cfg?.optBoolean("blockIncognitoAndDoh", true) ?: true
        val blkVpn = cfg?.optBoolean("blockVpnsAndProxies", true) ?: true
        val dotHost = cfg?.optString("dotHostname", "")?.takeIf { it != "null" } ?: ""
        val dohUrl = cfg?.optString("dohEndpoint", "")?.takeIf { it != "null" } ?: ""

        val nextBlocked = jsonArrayToSet(data.optJSONArray("blockedDomains"))
        val nextAllowed = jsonArrayToSet(data.optJSONArray("allowedDomains"))
        val nextKeywords = jsonArrayToSet(data.optJSONArray("activeCategoryKeywords"))

        externalBrowserProtection = extProt
        blockExternalBrowsers = blkExt
        blockIncognitoAndDoh = blkIncog
        blockVpnsAndProxies = blkVpn
        blockedDomains = nextBlocked
        allowedDomains = nextAllowed
        categoryKeywords = nextKeywords
        dotHostname = dotHost
        dohEndpoint = dohUrl

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean("externalBrowserProtection", extProt)
            .putBoolean("blockExternalBrowsers", blkExt)
            .putBoolean("blockIncognitoAndDoh", blkIncog)
            .putBoolean("blockVpnsAndProxies", blkVpn)
            .putString("blockedDomainsJson", setToJson(nextBlocked))
            .putString("allowedDomainsJson", setToJson(nextAllowed))
            .putString("categoryKeywordsJson", setToJson(nextKeywords))
            .putString("dotHostname", dotHost)
            .putString("dohEndpoint", dohUrl)
            .apply()

        try {
            val appCtx = context.applicationContext
            val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (dpm.isDeviceOwnerApp(appCtx.packageName)) {
                val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)
                if (blkVpn) {
                    dpm.addUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_VPN)
                } else {
                    dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_CONFIG_VPN)
                }
            }
        } catch (_: Exception) {}

        // Apply system-wide PowerDNS Private DNS (DoT) when provisioned as Device Owner on Android 10+
        if (dotHost.isNotBlank() && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            try {
                val appCtx = context.applicationContext
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                if (dpm.isDeviceOwnerApp(appCtx.packageName)) {
                    val admin = ChildDeviceAdminReceiver.getComponentName(appCtx)
                    @Suppress("DEPRECATION")
                    dpm.setGlobalPrivateDnsModeSpecifiedHost(admin, dotHost)
                }
            } catch (_: Exception) {
            }
        }
    }

    fun normalizeDomain(rawInput: String): String {
        val cleaned = rawInput.trim().lowercase()
            .removePrefix("https://")
            .removePrefix("http://")
            .removePrefix("www.")
            .substringBefore("/")
            .substringBefore("?")
            .substringBefore(":")
        return cleaned
    }

    private val bypassProxyDomains = setOf(
        "translate.google.com",
        "translate.goog",
        "webcache.googleusercontent.com",
        "web.archive.org",
        "archive.ph",
        "archive.today",
        "12ft.io",
        "croxyproxy.com",
        "proxysite.com",
        "hidemyass.com",
        "kproxy.com",
        "blockaway.net",
        "plainproxy.com",
        "whoer.net",
        "proxify.com"
    )

    fun isDomainExplicitlyAllowed(rawUrlOrDomain: String): Boolean {
        val domain = normalizeDomain(rawUrlOrDomain)
        if (domain.isBlank()) return false
        return allowedDomains.any { domain == it || domain.endsWith(".$it") }
    }

    fun evaluateWebsiteUrl(rawUrlOrDomain: String): String? {
        val domain = normalizeDomain(rawUrlOrDomain)
        if (domain.isBlank() || !domain.contains(".")) return null

        // Never block localhost / backend API
        if (domain == "localhost" || domain.startsWith("127.0.0.1") || domain.startsWith("10.0.2.2")) {
            return null
        }

        if (blockVpnsAndProxies) {
            // Block raw IP-literal browsing (IPv4 & IPv6)
            if (Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(domain) || domain.startsWith("[")) {
                return "Direct IP browsing ($domain) is blocked by Network Protection."
            }
            // Block web proxies, translation proxies & cache bypass tools
            if (bypassProxyDomains.any { domain == it || domain.endsWith(".$it") }) {
                return "Proxy / Cache bypass site ($domain) is blocked by Parent."
            }
            // Check Google AMP / ampproject embedded target domain
            val ampMatch = Regex("""(?:/amp/s/|cdn\.ampproject\.org/c/s/)([^/?#\s]+)""", RegexOption.IGNORE_CASE)
                .find(rawUrlOrDomain)
            if (ampMatch != null) {
                val innerDomain = normalizeDomain(ampMatch.groupValues[1])
                if (innerDomain.isNotBlank() && innerDomain != domain) {
                    val innerReason = evaluateWebsiteUrl(innerDomain)
                    if (innerReason != null) return innerReason
                }
            }
        }

        // Block check MUST run BEFORE allow check so specific block rules override broader allow rules
        if (blockedDomains.any { domain == it || domain.endsWith(".$it") }) {
            return "This website ($domain) is blocked by Parent Website Restrictions."
        }
        if (allowedDomains.any { domain == it || domain.endsWith(".$it") }) {
            return null
        }
        val lowerFull = rawUrlOrDomain.lowercase()
        if (categoryKeywords.any { domain.contains(it) || lowerFull.contains(it) }) {
            return "Prohibited website category detected ($domain)."
        }
        return null
    }

    fun getCurrentDhakaDateKey(): String {
        val fmt = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
        fmt.timeZone = java.util.TimeZone.getTimeZone("Asia/Dhaka")
        return fmt.format(java.util.Date())
    }

    @Synchronized
    fun ensureTodayUsageFresh(context: Context) {
        ensureInitialized(context)
        val currentDhaka = getCurrentDhakaDateKey()
        if (todayUsageDate != currentDhaka) {
            todayUsageDate = currentDhaka
            todayUsageByPackageJson = "{}"
            todayUsageSecondsByPackageJson = "{}"
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString("todayUsageDate", currentDhaka)
                .putString("todayUsageByPackageJson", "{}")
                .putString("todayUsageSecondsByPackageJson", "{}")
                .commit()
        }
    }

    @Synchronized
    fun updateTodayUsageJson(context: Context, usageJson: String) {
        ensureInitialized(context)
        val currentDhaka = getCurrentDhakaDateKey()
        todayUsageDate = currentDhaka
        todayUsageByPackageJson = usageJson
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("todayUsageDate", currentDhaka)
            .putString("todayUsageByPackageJson", usageJson)
            .commit()
    }

    private var usageTickPersistCounter: Int = 0

    @Synchronized
    fun incrementUsageSecond(context: Context, pkg: String) {
        if (pkg.isBlank()) return
        ensureTodayUsageFresh(context)
        try {
            val secMap = JSONObject(todayUsageSecondsByPackageJson)
            val minMap = JSONObject(todayUsageByPackageJson)
            val nextSecs = secMap.optInt(pkg, minMap.optInt(pkg, 0) * 60) + 1
            secMap.put(pkg, nextSecs)
            minMap.put(pkg, nextSecs / 60)
            todayUsageSecondsByPackageJson = secMap.toString()
            todayUsageByPackageJson = minMap.toString()

            usageTickPersistCounter++
            if (usageTickPersistCounter >= 5) {
                usageTickPersistCounter = 0
                val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                prefs.edit()
                    .putString("todayUsageDate", todayUsageDate)
                    .putString("todayUsageByPackageJson", todayUsageByPackageJson)
                    .putString("todayUsageSecondsByPackageJson", todayUsageSecondsByPackageJson)
                    .apply()
            }
        } catch (_: Exception) {
        }
    }

    @Synchronized
    fun updateTodayUsageSecondsJson(context: Context, usageSecondsJson: String) {
        ensureTodayUsageFresh(context)
        val currentDhaka = getCurrentDhakaDateKey()
        val mergedSecs = try {
            val existing = JSONObject(todayUsageSecondsByPackageJson)
            val incoming = JSONObject(usageSecondsJson)
            val keys = incoming.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val incVal = incoming.optInt(k, 0)
                val curVal = existing.optInt(k, 0)
                existing.put(k, maxOf(curVal, incVal))
            }
            existing.toString()
        } catch (_: Exception) {
            usageSecondsJson
        }
        todayUsageDate = currentDhaka
        todayUsageSecondsByPackageJson = mergedSecs
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("todayUsageDate", currentDhaka)
            .putString("todayUsageSecondsByPackageJson", mergedSecs)
            .commit()
    }

    private fun setToJson(set: Set<String>): String {
        val arr = JSONArray()
        for (item in set) {
            arr.put(item)
        }
        return arr.toString()
    }

    private fun longMapToJson(map: Map<String, Long>): String {
        val obj = JSONObject()
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    private fun stringMapToJson(map: Map<String, String>): String {
        val obj = JSONObject()
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    private fun parseLongMapJson(jsonStr: String?): Map<String, Long> {
        if (jsonStr.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(jsonStr)
            val result = mutableMapOf<String, Long>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optLong(k, 0L)
                if (k.isNotBlank() && v > 0L) {
                    result[k] = v
                }
            }
            result
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun parseStringMapJson(jsonStr: String?): Map<String, String> {
        if (jsonStr.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(jsonStr)
            val result = mutableMapOf<String, String>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optString(k, "")
                if (k.isNotBlank() && v.isNotBlank()) {
                    result[k] = v
                }
            }
            result
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun readLongMapFromPrefs(prefs: SharedPreferences, key: String): Map<String, Long> {
        return parseLongMapJson(prefs.getString(key, "{}"))
    }

    private fun readStringMapFromPrefs(prefs: SharedPreferences, key: String): Map<String, String> {
        return parseStringMapJson(prefs.getString(key, "{}"))
    }

    private fun readSetFromPrefs(
        prefs: SharedPreferences,
        jsonKey: String,
        legacySetKey: String
    ): Set<String> {
        val jsonStr = prefs.getString(jsonKey, null)
        if (!jsonStr.isNullOrBlank()) {
            try {
                val arr = JSONArray(jsonStr)
                val result = mutableSetOf<String>()
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i)
                    if (!v.isNullOrBlank()) {
                        result.add(v)
                    }
                }
                return result
            } catch (_: Exception) {
            }
        }
        val legacy = prefs.getStringSet(legacySetKey, null)
        return if (legacy != null) HashSet(legacy) else emptySet()
    }

    fun isPermissionLockedGranted(key: String): Boolean {
        return lockedGrantedPermissions.contains(key)
    }

    @Synchronized
    fun recordGrantedPermissions(context: Context, grantedKeys: Collection<String>) {
        if (grantedKeys.isEmpty()) return
        ensureInitialized(context)
        val merged = lockedGrantedPermissions.toMutableSet()
        val added = merged.addAll(grantedKeys.filter { it.isNotBlank() })
        if (!added) return
        lockedGrantedPermissions = merged.toSet()
        try {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString("lockedGrantedPermissionsJson", setToJson(lockedGrantedPermissions))
                .putStringSet("lockedGrantedPermissions", HashSet(lockedGrantedPermissions))
                .commit()
        } catch (_: Exception) {
        }
        if (isDeviceOwner(context)) {
            enforceUninstallProtection(context)
        }
    }

    fun collectPermissionSnapshot(context: Context): JSONObject {
        val appCtx = context.applicationContext
        val overlay = try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                android.provider.Settings.canDrawOverlays(appCtx)
            } else true
        } catch (_: Exception) { false }

        val accessibility = AppBlockerAccessibilityService.instance != null
        val usageStats = UsageSessionCollector.hasUsageStatsPermission(appCtx)
        val batteryOptimization = try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
                pm?.isIgnoringBatteryOptimizations(appCtx.packageName) == true
            } else true
        } catch (_: Exception) { false }

        val notifications = try {
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
            val enabled = nm?.areNotificationsEnabled() ?: true
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                enabled && appCtx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) ==
                    android.content.pm.PackageManager.PERMISSION_GRANTED
            } else {
                enabled
            }
        } catch (_: Exception) { false }

        val camera = try {
            appCtx.checkSelfPermission(android.Manifest.permission.CAMERA) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
        } catch (_: Exception) { false }

        val location = try {
            appCtx.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED ||
                appCtx.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
        } catch (_: Exception) { false }

        val callLog = try {
            appCtx.checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
        } catch (_: Exception) { false }

        val sms = try {
            appCtx.checkSelfPermission(android.Manifest.permission.READ_SMS) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
        } catch (_: Exception) { false }

        val deviceAdmin = isDeviceAdminActive(appCtx)
        val deviceOwner = isDeviceOwner(appCtx)

        val grantedNow = mutableListOf<String>()
        if (overlay) grantedNow.add("overlay")
        if (accessibility) grantedNow.add("accessibility")
        if (usageStats) grantedNow.add("usageStats")
        if (batteryOptimization) grantedNow.add("batteryOptimization")
        if (notifications) grantedNow.add("notifications")
        if (camera) grantedNow.add("camera")
        if (location) grantedNow.add("location")
        if (callLog) grantedNow.add("callLog")
        if (sms) grantedNow.add("sms")
        if (deviceAdmin) grantedNow.add("deviceAdmin")
        if (grantedNow.isNotEmpty()) {
            recordGrantedPermissions(appCtx, grantedNow)
        }

        return JSONObject().apply {
            put("overlay", overlay)
            put("accessibility", accessibility)
            put("usageStats", usageStats)
            put("batteryOptimization", batteryOptimization)
            put("notifications", notifications)
            put("camera", camera)
            put("location", location)
            put("callLog", callLog)
            put("sms", sms)
            put("deviceAdmin", deviceAdmin)
            put("deviceOwner", deviceOwner)
        }
    }

    fun buildMissingPermissionsArray(snapshot: JSONObject): JSONArray {
        val defs = listOf(
            Triple("overlay", "OVERLAY", "Display Over Other Apps permission is disabled on the child device."),
            Triple("accessibility", "ACCESSIBILITY", "Accessibility Service is disabled on the child device."),
            Triple("usageStats", "USAGE_STATS", "Usage Access permission is disabled on the child device."),
            Triple("batteryOptimization", "BATTERY", "Battery optimization exemption is disabled on the child device."),
            Triple("notifications", "NOTIFICATIONS", "Notification permission is disabled on the child device."),
            Triple("camera", "CAMERA", "Camera permission is disabled on the child device."),
            Triple("location", "LOCATION", "Location permission is disabled on the child device."),
            Triple("callLog", "CALL_LOG", "Call Log permission is disabled on the child device."),
            Triple("sms", "SMS", "SMS permission is disabled on the child device."),
            Triple("deviceAdmin", "DEVICE_ADMIN", "Device Admin protection is deactivated on the child device.")
        )
        val labels = mapOf(
            "overlay" to "Display Over Other Apps",
            "accessibility" to "Accessibility Service",
            "usageStats" to "Usage Access",
            "batteryOptimization" to "Unrestricted Battery",
            "notifications" to "Notifications",
            "camera" to "Camera",
            "location" to "Location",
            "callLog" to "Call Logs",
            "sms" to "SMS",
            "deviceAdmin" to "Device Admin"
        )
        val arr = JSONArray()
        for ((key, code, reason) in defs) {
            if (!snapshot.optBoolean(key, false)) {
                arr.put(JSONObject().apply {
                    put("key", code)
                    put("permKey", key)
                    put("label", labels[key] ?: code)
                    put("reason", reason)
                })
            }
        }
        return arr
    }
}
