package com.childapp

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class ChildNotificationListenerService : NotificationListenerService() {

    private val executor = Executors.newSingleThreadExecutor()

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName || pkg == "android" || pkg == "com.android.systemui") return

        val notif = sbn.notification ?: return
        if ((notif.flags and Notification.FLAG_ONGOING_EVENT) != 0) return

        val extras = notif.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim() ?: ""
        if (title.isBlank() && text.isBlank()) return

        val postedAt = sbn.postTime
        val appName = try {
            val ai = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(ai)?.toString() ?: pkg
        } catch (_: Exception) {
            pkg
        }

        executor.execute {
            try {
                PolicyStore.ensureInitialized(applicationContext)
                if (PolicyStore.childDeviceId.isNotBlank() || PolicyStore.hasServerPolicy) {
                    MonitorForegroundService.startIfNeeded(applicationContext)
                }
                val baseUrl = PolicyStore.getServerBaseUrl(applicationContext)
                val hwId = PolicyStore.hardwareId
                val devId = PolicyStore.childDeviceId
                if (hwId.isBlank() && devId.isBlank()) return@execute

                val arr = JSONArray().apply {
                    put(JSONObject().apply {
                        put("packageName", pkg)
                        put("appName", appName)
                        put("title", title)
                        put("text", text)
                        put("postedAt", postedAt)
                    })
                }
                val payload = JSONObject().apply {
                    if (hwId.isNotBlank()) put("hardwareId", hwId)
                    if (devId.isNotBlank()) put("childDeviceId", devId)
                    put("notifications", arr)
                }

                var conn: HttpURLConnection? = null
                try {
                    conn = (URL("$baseUrl/content-safety/notifications/sync").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 5000
                        readTimeout = 5000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    }
                    OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                        it.write(payload.toString())
                        it.flush()
                    }
                    conn.responseCode
                } finally {
                    conn?.disconnect()
                }
            } catch (_: Exception) {
            }
        }
    }
}
