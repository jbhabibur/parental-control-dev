package com.childapp

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * Persistent foreground service that:
 * 1. Keeps the ongoing "Child Device Protected — This device is monitored by parent" notification visible.
 * 2. Prevents Xiaomi MIUI / HyperOS / Android from killing background monitoring.
 * 3. Headlessly syncs policy, today's UsageStats sessions, and installed apps to Parent backend
 *    even when the Child UI / app drawer is completely closed.
 */
class MonitorForegroundService : Service() {

    companion object {
        private const val CHANNEL_ID = "child_protection_monitor_channel"
        private const val NOTIFICATION_ID = 4101
        private const val ACTION_SYNC_APPS_NOW = "com.childapp.ACTION_SYNC_APPS_NOW"
        private const val ACTION_RESTORE_NOTIFICATION = "com.childapp.ACTION_RESTORE_NOTIFICATION"

        fun startIfNeeded(context: Context) {
            try {
                val intent = Intent(context.applicationContext, MonitorForegroundService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun triggerAppsSyncNow(context: Context) {
            try {
                val intent = Intent(context.applicationContext, MonitorForegroundService::class.java).apply {
                    action = ACTION_SYNC_APPS_NOW
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            } catch (_: Exception) {
            }
        }
    }

    private var syncScheduler: ScheduledExecutorService? = null
    private var eventExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private var syncTickCount: Int = 0
    private var screenReceiverRegistered: Boolean = false
    private var callSmsObserverRegistered: Boolean = false
    private var lastCallSmsObserverSyncMs: Long = 0L
    private var lastPermissionSnapshotHash: String = ""

    private val callSmsContentObserver = object : android.database.ContentObserver(
        android.os.Handler(android.os.Looper.getMainLooper())
    ) {
        override fun onChange(selfChange: Boolean) {
            super.onChange(selfChange)
            val now = System.currentTimeMillis()
            if (now - lastCallSmsObserverSyncMs < 2000L) return
            lastCallSmsObserverSyncMs = now
            eventExecutor.execute {
                try {
                    PolicyStore.ensureInitialized(this@MonitorForegroundService)
                    val baseUrl = PolicyStore.getServerBaseUrl(this@MonitorForegroundService)
                    val hwId = PolicyStore.hardwareId
                    val devId = PolicyStore.childDeviceId
                    if (hwId.isNotBlank() || devId.isNotBlank()) {
                        syncCallsAndSmsToBackend(baseUrl, hwId, devId)
                    }
                } catch (_: Exception) {
                }
            }
        }
    }

    private val screenStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val state = when (action) {
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> "ON"
                Intent.ACTION_SCREEN_OFF -> "OFF"
                else -> return
            }
            eventExecutor.execute {
                sendScreenEventToBackend(state)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        PolicyStore.ensureInitialized(this)
        promoteToForeground()
        registerScreenStateReceiver()
        registerCallSmsObservers()
        startHeadlessBackgroundSync()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        promoteToForeground()
        registerScreenStateReceiver()
        registerCallSmsObservers()
        startHeadlessBackgroundSync()
        schedulePeriodicWatchdogIfBound()
        if (intent?.action == ACTION_SYNC_APPS_NOW) {
            eventExecutor.execute {
                syncInstalledAppsToBackend()
            }
        }
        return START_STICKY
    }

    private fun syncInstalledAppsToBackend() {
        try {
            PolicyStore.ensureInitialized(this)
            val baseUrl = PolicyStore.getServerBaseUrl(this)
            val rawAndroidId = try {
                Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            } catch (_: Exception) {
                ""
            }
            val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
            if (hwId.isBlank()) return
            val installedApps = UsageSessionCollector.collectInstalledAppsPayload(this)
            if (installedApps.length() > 0) {
                val payload = JSONObject().apply {
                    put("hardwareId", hwId)
                    put("installedApps", installedApps)
                }
                postJson("$baseUrl/child-apps/sync", payload)
            }
        } catch (_: Exception) {
        }
    }

    private fun registerCallSmsObservers() {
        if (callSmsObserverRegistered) return
        try {
            if (checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                contentResolver.registerContentObserver(
                    android.provider.CallLog.Calls.CONTENT_URI,
                    true,
                    callSmsContentObserver
                )
            }
            if (checkSelfPermission(android.Manifest.permission.READ_SMS) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                contentResolver.registerContentObserver(
                    android.provider.Telephony.Sms.CONTENT_URI,
                    true,
                    callSmsContentObserver
                )
            }
            callSmsObserverRegistered = true
        } catch (_: Exception) {
        }
    }

    private fun syncCallsAndSmsToBackend(baseUrl: String, hwId: String, deviceId: String) {
        try {
            val calls = UsageSessionCollector.collectRecentCallLogs(this, 50)
            val sms = UsageSessionCollector.collectRecentSmsLogs(this, 50)
            if (calls.length() > 0 || sms.length() > 0) {
                val payload = JSONObject().apply {
                    if (hwId.isNotBlank()) put("hardwareId", hwId)
                    if (deviceId.isNotBlank()) put("childDeviceId", deviceId)
                    put("calls", calls)
                    put("sms", sms)
                }
                postJson("$baseUrl/content-safety/calls-sms/sync", payload)
            }
        } catch (_: Exception) {
        }
    }

    private fun registerScreenStateReceiver() {
        if (screenReceiverRegistered) return
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenStateReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenStateReceiver, filter)
            }
            screenReceiverRegistered = true
        } catch (_: Exception) {
        }
    }

    private fun sendScreenEventToBackend(state: String) {
        try {
            PolicyStore.ensureInitialized(this)
            val baseUrl = PolicyStore.getServerBaseUrl(this)
            val rawAndroidId = try {
                Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            } catch (_: Exception) {
                ""
            }
            val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
            if (hwId.isBlank()) return

            val payload = JSONObject().apply {
                put("hardwareId", hwId)
                if (PolicyStore.childDeviceId.isNotBlank()) {
                    put("childDeviceId", PolicyStore.childDeviceId)
                }
                put("state", state)
                put("timestamp", System.currentTimeMillis())
            }
            postJson("$baseUrl/device/screen-event", payload)
        } catch (_: Exception) {
        }
    }

    private fun startHeadlessBackgroundSync() {
        if (syncScheduler != null && !syncScheduler!!.isShutdown) return
        val scheduler = Executors.newSingleThreadScheduledExecutor()
        syncScheduler = scheduler
        scheduler.scheduleAtFixedRate({
            try {
                runBackgroundSyncCycle()
            } catch (_: Exception) {
            }
        }, 5L, 45L, TimeUnit.SECONDS)

        // Fast 10-second live usage sync while screen is ON (saves to DB + emits parent:usage_synced)
        scheduler.scheduleAtFixedRate({
            try {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                val isScreenOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                    pm?.isInteractive == true
                } else {
                    @Suppress("DEPRECATION")
                    pm?.isScreenOn == true
                }
                if (isScreenOn) {
                    syncTodayUsageOnly()
                }
            } catch (_: Exception) {
            }
        }, 3L, 10L, TimeUnit.SECONDS)

        // Fast 4-second poller for Parent Remote Camera / Screen Mirroring commands
        scheduler.scheduleAtFixedRate({
            try {
                PolicyStore.ensureInitialized(this)
                val baseUrl = PolicyStore.getServerBaseUrl(this)
                val rawAndroidId = try {
                    Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
                } catch (_: Exception) {
                    ""
                }
                val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
                val deviceId = PolicyStore.childDeviceId
                if (hwId.isNotBlank() && deviceId.isNotBlank()) {
                    pollRemoteMediaCommand(baseUrl, hwId, deviceId)
                }
            } catch (_: Exception) {
            }
        }, 1L, 2L, TimeUnit.SECONDS)
    }

    private fun syncTodayUsageOnly() {
        PolicyStore.ensureInitialized(this)
        val baseUrl = PolicyStore.getServerBaseUrl(this)
        val rawAndroidId = try {
            Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
        } catch (_: Exception) {
            ""
        }
        val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
        val deviceId = PolicyStore.childDeviceId
        if (hwId.isBlank() || deviceId.isBlank()) return
        val sessions = UsageSessionCollector.collectTodayUsageSessionsJson(this)
        val currentApp = UsageSessionCollector.getCurrentForegroundApp(this)
        if (sessions.length() > 0 || currentApp != null) {
            val payload = JSONObject().apply {
                put("hardwareId", hwId)
                put("sessions", sessions)
                if (currentApp != null) {
                    put("currentAppPackage", currentApp.first)
                    put("currentAppName", currentApp.second)
                }
            }
            postJson("$baseUrl/app-management/$deviceId/usage/sync", payload)
        }
    }

    private fun runBackgroundSyncCycle() {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val wakeLock = try {
            pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ChildApp:BgSyncWakeLock")?.apply {
                setReferenceCounted(false)
                acquire(25_000L)
            }
        } catch (_: Exception) {
            null
        }
        try {
            runBackgroundSyncCycleInternal()
        } finally {
            try {
                if (wakeLock?.isHeld == true) {
                    wakeLock.release()
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun runBackgroundSyncCycleInternal() {
        PolicyStore.ensureInitialized(this)
        val baseUrl = PolicyStore.getServerBaseUrl(this)
        val rawAndroidId = try {
            Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
        } catch (_: Exception) {
            ""
        }
        val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
        if (hwId.isBlank()) return

        // 1. Fetch latest policy & discover childDeviceId if not cached yet
        var deviceId = PolicyStore.childDeviceId
        try {
            val policyConn = (URL("$baseUrl/app-management/child-policy/$hwId").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 5000
                setRequestProperty("Accept", "application/json")
            }
            if (policyConn.responseCode in 200..299) {
                val body = policyConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val dataObj = JSONObject(body).optJSONObject("data")
                if (dataObj != null) {
                    PolicyStore.applyServerPolicyJson(this, dataObj)
                    val resolvedId = dataObj.optString("deviceId", "")
                    if (resolvedId.isNotBlank()) {
                        deviceId = resolvedId
                    }
                }
            } else if (policyConn.responseCode == 404 && PolicyStore.hasServerPolicy && PolicyStore.childDeviceId.isNotBlank()) {
                val errBody = try {
                    policyConn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                } catch (_: Exception) { "" }
                if (errBody.contains("\"unbound\":true", ignoreCase = true) || errBody.contains("\"unbound\": true", ignoreCase = true)) {
                    PolicyStore.releaseAllProtectionsOnUnbind(this)
                    policyConn.disconnect()
                    return
                }
            }
            policyConn.disconnect()
        } catch (_: Exception) {
        }

        // Keep Device Owner locks & runtime permissions enforced continuously while bound
        if (PolicyStore.hasServerPolicy) {
            PolicyStore.enforceUninstallProtection(this)
        }

        // 1b. Fetch latest Safe Browsing & PowerDNS policy
        try {
            val sbConn = (URL("$baseUrl/safe-browsing/child-policy/$hwId").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 5000
                setRequestProperty("Accept", "application/json")
            }
            if (sbConn.responseCode in 200..299) {
                val sbBody = sbConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val sbData = JSONObject(sbBody).optJSONObject("data")
                if (sbData != null) {
                    PolicyStore.applySafeBrowsingJson(this, sbData)
                }
            }
            sbConn.disconnect()
        } catch (_: Exception) {
        }

        // 2. Sync today's UsageStats sessions to Parent backend (and 30-day backfill periodically)
        if (deviceId.isNotBlank() && UsageSessionCollector.hasUsageStatsPermission(this)) {
            try {
                val sessions = UsageSessionCollector.collectTodayUsageSessionsJson(this)
                if (sessions.length() > 0) {
                    val payload = JSONObject().apply {
                        put("hardwareId", hwId)
                        put("sessions", sessions)
                    }
                    postJson("$baseUrl/app-management/$deviceId/usage/sync", payload)
                }
            } catch (_: Exception) {
            }

            if (syncTickCount % 12 == 0) {
                try {
                    val historySessions = UsageSessionCollector.collectHistoricalUsageSessionsJson(this, 30)
                    val total = historySessions.length()
                    val chunkSize = 250
                    var idx = 0
                    while (idx < total) {
                        val end = minOf(idx + chunkSize, total)
                        val chunk = JSONArray()
                        for (i in idx until end) {
                            chunk.put(historySessions.getJSONObject(i))
                        }
                        val payload = JSONObject().apply {
                            put("hardwareId", hwId)
                            put("sessions", chunk)
                        }
                        postJson("$baseUrl/app-management/$deviceId/usage/sync", payload)
                        idx = end
                    }
                } catch (_: Exception) {
                }
            }
        }

        // 2b. Sync Child's latest GPS coordinates for Geofencing
        syncChildGpsLocationToBackend(baseUrl, hwId, deviceId)

        // 2c. Sync Child's Battery, Charging & Network Type (WIFI / MOBILE_DATA)
        syncChildTelemetryToBackend(baseUrl, hwId)

        // 2d. Poll pending Remote Camera / Screen Mirroring command
        pollRemoteMediaCommand(baseUrl, hwId, deviceId)

        // 2e. Report live permission status to Parent backend (immediately on change or every 4th cycle)
        syncPermissionStatusToBackend(baseUrl, hwId, deviceId, force = (syncTickCount % 4 == 0))

        // 3. Periodically sync installed apps (every 3rd cycle ~2.25 mins, and on first cycle)
        if (syncTickCount % 3 == 0) {
            try {
                val installedApps = UsageSessionCollector.collectInstalledAppsPayload(this)
                if (installedApps.length() > 0) {
                    val payload = JSONObject().apply {
                        put("hardwareId", hwId)
                        put("installedApps", installedApps)
                    }
                    postJson("$baseUrl/child-apps/sync", payload)
                }
            } catch (_: Exception) {
            }

            syncCallsAndSmsToBackend(baseUrl, hwId, deviceId)
        }
        // 4. Periodically sync recent gallery thumbnails (every 5th cycle and on first cycle)
        if (syncTickCount % 5 == 0) {
            try {
                val photos = UsageSessionCollector.collectRecentGalleryThumbnails(this, 30)
                if (photos.length() > 0) {
                    val payload = JSONObject().apply {
                        put("hardwareId", hwId)
                        if (deviceId.isNotBlank()) put("childDeviceId", deviceId)
                        put("photos", photos)
                    }
                    postJson("$baseUrl/device/gallery-sync", payload)
                }
            } catch (_: Exception) {
            }
        }
        syncTickCount++
    }

    private fun syncChildGpsLocationToBackend(baseUrl: String, hwId: String, deviceId: String) {
        try {
            val hasFine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
            val hasCoarse = checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
            if (!hasFine && !hasCoarse) return

            val lm = getSystemService(Context.LOCATION_SERVICE) as? android.location.LocationManager ?: return
            val providers = listOf(
                android.location.LocationManager.GPS_PROVIDER,
                android.location.LocationManager.NETWORK_PROVIDER,
                android.location.LocationManager.PASSIVE_PROVIDER
            )
            var bestLoc: android.location.Location? = null
            for (p in providers) {
                val loc = try { lm.getLastKnownLocation(p) } catch (_: Exception) { null }
                if (loc != null && (bestLoc == null || loc.time > bestLoc.time)) {
                    bestLoc = loc
                }
            }
            if (bestLoc != null) {
                val payload = JSONObject().apply {
                    put("hardwareId", hwId)
                    if (deviceId.isNotBlank()) put("childDeviceId", deviceId)
                    put("latitude", bestLoc.latitude)
                    put("longitude", bestLoc.longitude)
                }
                postJson("$baseUrl/app-management/child-location", payload)
            }
        } catch (_: Exception) {
        }
    }

    private fun syncChildTelemetryToBackend(baseUrl: String, hwId: String) {
        try {
            val bm = getSystemService(Context.BATTERY_SERVICE) as? android.os.BatteryManager
            val batteryLevel = bm?.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
                ?.takeIf { it in 0..100 }
            val isCharging = bm?.isCharging ?: false

            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
            var networkType = "OFFLINE"
            if (cm != null) {
                val activeNet = cm.activeNetwork
                val caps = if (activeNet != null) cm.getNetworkCapabilities(activeNet) else null
                networkType = when {
                    caps == null -> "OFFLINE"
                    caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "WIFI"
                    caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "MOBILE_DATA"
                    caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "WIFI"
                    else -> "ONLINE"
                }
            }

            val payload = JSONObject().apply {
                put("hardwareId", hwId)
                if (batteryLevel != null) put("batteryLevel", batteryLevel)
                put("isCharging", isCharging)
                put("networkType", networkType)
            }
            postJson("$baseUrl/remote-media/telemetry", payload)
        } catch (_: Exception) {
        }
    }

    private fun pollRemoteMediaCommand(baseUrl: String, hwId: String, deviceId: String) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$baseUrl/remote-media/child-command/$hwId").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("Accept", "application/json")
            }
            if (conn.responseCode in 200..299) {
                val resp = conn.inputStream.bufferedReader().use { it.readText() }
                val root = JSONObject(resp)
                val data = root.optJSONObject("data")
                if (data == null) {
                    if (RemoteMediaService.activeSessionId.isNotBlank()) {
                        RemoteMediaService.stop(this)
                    }
                    return
                }
                val sessionId = data.optString("id", "")
                val type = data.optString("type", "")
                val facing = data.optString("cameraFacing", "BACK")
                if (sessionId.isNotBlank() &&
                    sessionId != RemoteMediaService.activeSessionId &&
                    sessionId != RemoteMediaService.lastRequestedSessionId
                ) {
                    when (type) {
                        "REMOTE_CAMERA" -> RemoteMediaService.startCamera(this, sessionId, deviceId, facing)
                        "SCREEN_MIRRORING" -> RemoteMediaService.requestScreenMirroring(this, sessionId, deviceId)
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            conn?.disconnect()
        }
    }

    private fun syncPermissionStatusToBackend(
        baseUrl: String,
        hwId: String,
        deviceId: String,
        force: Boolean = false
    ) {
        try {
            val snapshot = PolicyStore.collectPermissionSnapshot(this)
            val missing = PolicyStore.buildMissingPermissionsArray(snapshot)
            val currentHash = snapshot.toString()
            if (!force && currentHash == lastPermissionSnapshotHash) {
                return
            }
            val payload = JSONObject().apply {
                put("hardwareId", hwId)
                if (deviceId.isNotBlank()) put("childDeviceId", deviceId)
                put("permissions", snapshot)
                put("missingPermissions", missing)
            }
            postJson("$baseUrl/device/permission-status", payload)
            lastPermissionSnapshotHash = currentHash
        } catch (_: Exception) {
        }
    }

    private fun postJson(endpointUrl: String, payload: JSONObject) {
        val conn = (URL(endpointUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 5000
            readTimeout = 5000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            setRequestProperty("Accept", "application/json")
        }
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }
            conn.responseCode
        } finally {
            conn.disconnect()
        }
    }

    private fun promoteToForeground() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val existing = nm.getNotificationChannel(CHANNEL_ID)
                if (existing == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        "Parental Control Protection",
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Keeps real-time parental control app protection active"
                        setShowBadge(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    }
                    nm.createNotificationChannel(channel)
                }
            }

            val launchIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pendingIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags)

            val restoreIntent = Intent(this, MonitorForegroundService::class.java).apply {
                action = ACTION_RESTORE_NOTIFICATION
            }
            val restorePendingIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(this, 4102, restoreIntent, pendingFlags)
            } else {
                PendingIntent.getService(this, 4102, restoreIntent, pendingFlags)
            }

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }

            val notification = builder
                .setContentTitle("Child Device Protected")
                .setContentText("This device is monitored by parent")
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setContentIntent(pendingIntent)
                .setDeleteIntent(restorePendingIntent)
                .setOngoing(true)
                .build().apply {
                    flags = flags or Notification.FLAG_NO_CLEAR or Notification.FLAG_ONGOING_EVENT
                }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        scheduleRestartIfBound()
        startIfNeeded(applicationContext)
    }

    override fun onDestroy() {
        try {
            if (screenReceiverRegistered) {
                unregisterReceiver(screenStateReceiver)
                screenReceiverRegistered = false
            }
        } catch (_: Exception) {
        }
        try {
            syncScheduler?.shutdownNow()
        } catch (_: Exception) {
        }
        syncScheduler = null
        scheduleRestartIfBound()
        super.onDestroy()
    }

    private fun scheduleRestartIfBound() {
        try {
            PolicyStore.ensureInitialized(applicationContext)
            if (PolicyStore.childDeviceId.isBlank() && !PolicyStore.hasServerPolicy) return

            val restartIntent = Intent(applicationContext, MonitorForegroundService::class.java)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_ONE_SHOT
            }
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(applicationContext, 4199, restartIntent, flags)
            } else {
                PendingIntent.getService(applicationContext, 4199, restartIntent, flags)
            }
            val am = getSystemService(Context.ALARM_SERVICE) as? android.app.AlarmManager ?: return
            val triggerAt = System.currentTimeMillis() + 1500L
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.canScheduleExactAlarms()
            } else {
                true
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                if (canExact) {
                    am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi)
                } else {
                    am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi)
                }
            } else {
                am.set(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
        } catch (_: Exception) {
        }
    }

    private fun schedulePeriodicWatchdogIfBound() {
        try {
            PolicyStore.ensureInitialized(applicationContext)
            if (PolicyStore.childDeviceId.isBlank() && !PolicyStore.hasServerPolicy) return

            val watchdogIntent = Intent(applicationContext, MonitorForegroundService::class.java)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(applicationContext, 4200, watchdogIntent, flags)
            } else {
                PendingIntent.getService(applicationContext, 4200, watchdogIntent, flags)
            }
            val am = getSystemService(Context.ALARM_SERVICE) as? android.app.AlarmManager ?: return
            val intervalMs = 5L * 60L * 1000L // Every 5 minutes watchdog
            am.setInexactRepeating(
                android.app.AlarmManager.RTC_WAKEUP,
                System.currentTimeMillis() + intervalMs,
                intervalMs,
                pi,
            )
        } catch (_: Exception) {
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
