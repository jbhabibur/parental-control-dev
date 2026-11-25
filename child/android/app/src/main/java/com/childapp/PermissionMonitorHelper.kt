package com.childapp

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Process
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object PermissionMonitorHelper {

    data class PermissionState(
        val key: String,
        val label: String,
        val granted: Boolean
    )

    fun getCurrentPermissionStates(context: Context): List<PermissionState> {
        return listOf(
            PermissionState(
                key = "ACCESSIBILITY",
                label = "Accessibility Service",
                granted = isAccessibilityEnabled(context)
            ),
            PermissionState(
                key = "USAGE_STATS",
                label = "Usage Access",
                granted = isUsageAccessGranted(context)
            ),
            PermissionState(
                key = "SYSTEM_ALERT_WINDOW",
                label = "Display Over Other Apps",
                granted = Settings.canDrawOverlays(context)
            ),
            PermissionState(
                key = "DEVICE_ADMIN",
                label = "Device Admin",
                granted = isDeviceAdminActive(context)
            )
        )
    }

    fun isAccessibilityEnabled(context: Context): Boolean {
        return try {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return false
            val enabledServices = am.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK
            )
            enabledServices.any {
                it.resolveInfo?.serviceInfo?.packageName == context.packageName
            }
        } catch (_: Exception) {
            false
        }
    }

    fun isUsageAccessGranted(context: Context): Boolean {
        return try {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
                ?: return false
            val mode = appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName
            )
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    fun isDeviceAdminActive(context: Context): Boolean {
        return try {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            val adminComp = ComponentName(context, MyDeviceAdminReceiver::class.java)
            dpm.isAdminActive(adminComp)
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Checks permissions and reports any disabled (OFF) permissions to the backend.
     */
    fun checkAndNotifyIfPermissionOff(
        context: Context,
        apiBaseUrl: String,
        hardwareId: String,
        sessionToken: String? = null
    ) {
        val states = getCurrentPermissionStates(context)
        val disabledList = states.filter { !it.granted }

        if (disabledList.isEmpty()) {
            return
        }

        val prefs = context.getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
        val currentSignature = disabledList.joinToString("|") { it.key }
        val previousSignature = prefs.getString("last_disabled_permissions", "") ?: ""
        val lastSentAt = prefs.getLong("last_permission_alert_at", 0L)
        val now = System.currentTimeMillis()

        val shouldSend = currentSignature != previousSignature || (now - lastSentAt) > 120_000L
        if (!shouldSend) {
            return
        }

        Thread {
            try {
                val cleanBase = apiBaseUrl.trimEnd('/')
                val url = URL("$cleanBase/device/permission-status")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                }

                val missingArray = JSONArray()
                for (perm in disabledList) {
                    missingArray.put(
                        JSONObject().apply {
                            put("key", perm.key)
                            put("label", perm.label)
                            put("granted", false)
                        }
                    )
                }

                val payload = JSONObject().apply {
                    put("hardwareId", hardwareId)
                    if (!sessionToken.isNullOrBlank()) {
                        put("sessionToken", sessionToken)
                    }
                    put("missingPermissions", missingArray)
                    put("missingCount", disabledList.size)
                }

                OutputStreamWriter(conn.outputStream).use { writer ->
                    writer.write(payload.toString())
                    writer.flush()
                }

                val code = conn.responseCode
                if (code in 200..299) {
                    prefs.edit()
                        .putString("last_disabled_permissions", currentSignature)
                        .putLong("last_permission_alert_at", now)
                        .apply()
                }
                conn.disconnect()
            } catch (e: Exception) {
                Log.e("PermissionMonitor", "Failed to notify backend: ${e.message}")
            }
        }.start()
    }
}