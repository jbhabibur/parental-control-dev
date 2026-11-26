package com.childapp

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thread-safe, zero-latency in-memory + disk policy store shared directly between
 * InstalledAppsModule (React Native bridge) and AppBlockerAccessibilityService.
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
    var temporaryUnlocks: Map<String, Long> = emptyMap()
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
    var serverBaseUrl: String = "http://localhost:5000/api"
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
            .toMutableSet()
        rawAllowed.addAll(alwaysAllowedPackages)
        allowedPackages = rawAllowed.toSet()

        temporaryUnlocks = readLongMapFromPrefs(prefs, "temporaryUnlocksJson")
        pendingRequestPackages = readSetFromPrefs(prefs, "pendingRequestsJson", "pendingRequestPackages")
        rejectedRequestPackages = readSetFromPrefs(prefs, "rejectedRequestsJson", "rejectedRequestPackages")

        appLimitRulesJson = prefs.getString("appLimitRulesJson", "[]") ?: "[]"
        todayUsageByPackageJson = prefs.getString("todayUsageByPackageJson", "{}") ?: "{}"

        serverBaseUrl = prefs.getString("serverBaseUrl", "http://localhost:5000/api")
            ?: "http://localhost:5000/api"
        childDeviceId = prefs.getString("childDeviceId", "") ?: ""
        hardwareId = prefs.getString("hardwareId", "") ?: ""
        sessionToken = prefs.getString("sessionToken", "") ?: ""

        initialized = true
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
        if (baseUrl.isNotBlank()) serverBaseUrl = baseUrl.trimEnd('/')
        if (deviceId.isNotBlank()) childDeviceId = deviceId
        if (hwId.isNotBlank()) hardwareId = hwId
        if (token.isNotBlank()) sessionToken = token

        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("serverBaseUrl", serverBaseUrl)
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
        alwaysAllowed: Set<String>,
        blocked: Set<String>,
        allowed: Set<String>,
        rulesJson: String,
        tempUnlocksJson: String = "{}",
        pendingReqs: Set<String>? = null,
        rejectedReqs: Set<String>? = null
    ) {
        val cleanAlways = alwaysAllowed.filter { it.isNotBlank() }.toSet()
        val parsedTempUnlocks = parseLongMapJson(tempUnlocksJson)
            .filterKeys { !cleanAlways.contains(it) }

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

        hasServerPolicy = true
        isDeviceLocked = isLocked
        allowAppInstall = allowInstall
        allowUninstall = allowUninst
        alwaysAllowedPackages = cleanAlways
        blockedPackages = cleanBlocked
        allowedPackages = cleanAllowed
        temporaryUnlocks = parsedTempUnlocks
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
            .putString("alwaysAllowedJson", setToJson(cleanAlways))
            .putString("blockedJson", setToJson(cleanBlocked))
            .putString("allowedJson", setToJson(cleanAllowed))
            .putString("temporaryUnlocksJson", longMapToJson(parsedTempUnlocks))
            .putString("pendingRequestsJson", setToJson(nextPending))
            .putString("rejectedRequestsJson", setToJson(nextRejected))
            .putStringSet("alwaysAllowedPackages", HashSet(cleanAlways))
            .putStringSet("blockedPackages", HashSet(cleanBlocked))
            .putStringSet("allowedPackages", HashSet(cleanAllowed))
            .putString("appLimitRulesJson", appLimitRulesJson)
            .putLong("updatedAtMs", System.currentTimeMillis())
            .commit()
    }

    /**
     * Parses a policy JSON object directly from GET /api/app-management/child-policy/:hardwareId
     * so the native AccessibilityService can self-sync in real time even when React Native JS is backgrounded.
     */
    @Synchronized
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
        val tempUnlocksObj = data.optJSONObject("temporaryUnlocks")
        val tempUnlocksStr = tempUnlocksObj?.toString() ?: "{}"
        val rulesArr = data.optJSONArray("appLimitRules")
        val rulesStr = rulesArr?.toString() ?: appLimitRulesJson

        val devId = data.optString("deviceId", "")
        val hwId = data.optString("hardwareId", "")
        if (devId.isNotBlank() || hwId.isNotBlank()) {
            saveDeviceCredentials(context, serverBaseUrl, devId, hwId, sessionToken)
        }

        updatePolicy(
            context = context,
            isLocked = data.optBoolean("isLocked", false),
            allowInstall = data.optBoolean("allowAppInstall", false),
            allowUninst = data.optBoolean("allowUninstall", false),
            alwaysAllowed = alwaysSet,
            blocked = blockedSet,
            allowed = allowedSet,
            rulesJson = rulesStr,
            tempUnlocksJson = tempUnlocksStr,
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

    fun isTemporarilyUnlockedNow(pkg: String): Boolean {
        val untilMs = temporaryUnlocks[pkg] ?: return false
        return isTimestampActive(untilMs)
    }

    private fun isTimestampActive(untilMs: Long?): Boolean {
        return untilMs != null && untilMs > System.currentTimeMillis()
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

    private fun longMapToJson(map: Map<String, Long>): String {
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

    private fun readLongMapFromPrefs(prefs: SharedPreferences, key: String): Map<String, Long> {
        return parseLongMapJson(prefs.getString(key, "{}"))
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
