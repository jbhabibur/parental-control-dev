package com.childapp

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

/**
 * Thread-safe, zero-latency in-memory + disk policy store shared directly between
 * InstalledAppsModule (React Native bridge) and AppBlockerAccessibilityService.
 *
 * Avoids Android's SharedPreferences.getStringSet/putStringSet mutability & stale reference bug
 * by storing JSON arrays on disk with synchronous commit() and serving reads from volatile sets.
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
    var allowAppInstall: Boolean = false
        private set

    @Volatile
    var allowUninstall: Boolean = false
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
    var appLimitRulesJson: String = "[]"
        private set

    @Volatile
    var todayUsageByPackageJson: String = "{}"
        private set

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
        allowAppInstall = prefs.getBoolean("allowAppInstall", false)
        allowUninstall = prefs.getBoolean("allowUninstall", false)

        alwaysAllowedPackages = readSetFromPrefs(prefs, "alwaysAllowedJson", "alwaysAllowedPackages")
        blockedPackages = readSetFromPrefs(prefs, "blockedJson", "blockedPackages")
            .filterNot { alwaysAllowedPackages.contains(it) }
            .toSet()

        val rawAllowed = readSetFromPrefs(prefs, "allowedJson", "allowedPackages")
            .filterNot { blockedPackages.contains(it) }
            .toMutableSet()
        rawAllowed.addAll(alwaysAllowedPackages)
        allowedPackages = rawAllowed.toSet()

        appLimitRulesJson = prefs.getString("appLimitRulesJson", "[]") ?: "[]"
        todayUsageByPackageJson = prefs.getString("todayUsageByPackageJson", "{}") ?: "{}"
        initialized = true
    }

    @Synchronized
    fun updatePolicy(
        context: Context,
        isLocked: Boolean,
        allowInstall: Boolean,
        allowUninst: Boolean,
        alwaysAllowed: Set<String>,
        blocked: Set<String>,
        allowed: Set<String>,
        rulesJson: String
    ) {
        val cleanAlways = alwaysAllowed.filter { it.isNotBlank() }.toSet()
        // Condition 2: AlwaysAllowed apps can never be blocked
        val cleanBlocked = blocked.filter { it.isNotBlank() && !cleanAlways.contains(it) }.toSet()
        val cleanAllowed = (allowed.filter { it.isNotBlank() && !cleanBlocked.contains(it) } + cleanAlways).toSet()

        hasServerPolicy = true
        isDeviceLocked = isLocked
        allowAppInstall = allowInstall
        allowUninstall = allowUninst
        alwaysAllowedPackages = cleanAlways
        blockedPackages = cleanBlocked
        allowedPackages = cleanAllowed
        appLimitRulesJson = rulesJson.ifBlank { "[]" }
        initialized = true

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean("hasServerPolicy", true)
            .putBoolean("isDeviceLocked", isLocked)
            .putBoolean("allowAppInstall", allowInstall)
            .putBoolean("allowUninstall", allowUninst)
            .putString("alwaysAllowedJson", setToJson(cleanAlways))
            .putString("blockedJson", setToJson(cleanBlocked))
            .putString("allowedJson", setToJson(cleanAllowed))
            // Keep StringSet copies in sync as well for backwards compatibility
            .putStringSet("alwaysAllowedPackages", HashSet(cleanAlways))
            .putStringSet("blockedPackages", HashSet(cleanBlocked))
            .putStringSet("allowedPackages", HashSet(cleanAllowed))
            .putString("appLimitRulesJson", appLimitRulesJson)
            .putLong("updatedAtMs", System.currentTimeMillis())
            .commit()
    }

    @Synchronized
    fun updateTodayUsageJson(context: Context, usageJson: String) {
        ensureInitialized(context)
        todayUsageByPackageJson = usageJson
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("todayUsageByPackageJson", usageJson)
            .commit()
    }

    private fun setToJson(set: Set<String>): String {
        val arr = JSONArray()
        for (item in set) {
            arr.put(item)
        }
        return arr.toString()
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
}
