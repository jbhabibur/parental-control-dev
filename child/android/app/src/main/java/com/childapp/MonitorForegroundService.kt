package com.childapp

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat

class MonitorForegroundService : Service() {

    companion object {
        private const val CHANNEL_ID = "parental_protection_channel"
        private const val NOTIFICATION_ID = 1001
        private const val CHECK_INTERVAL_MS = 30_000L
        private const val INITIAL_DELAY_MS = 5_000L
    }

    private val handler = Handler(Looper.getMainLooper())

    // Periodically checks if any critical permission was disabled and notifies the backend
    private val permissionCheckRunnable = object : Runnable {
        override fun run() {
            val prefs = applicationContext.getSharedPreferences(
                "ParentalControlRules",
                Context.MODE_PRIVATE
            )
            val hardwareId = prefs.getString("hardwareId", null)
            val sessionToken = prefs.getString("sessionToken", null)
            val apiBaseUrl = prefs.getString("apiBaseUrl", null)

            if (!hardwareId.isNullOrBlank() && !apiBaseUrl.isNullOrBlank()) {
                PermissionMonitorHelper.checkAndNotifyIfPermissionOff(
                    context = applicationContext,
                    apiBaseUrl = apiBaseUrl,
                    hardwareId = hardwareId,
                    sessionToken = sessionToken
                )
            }

            handler.postDelayed(this, CHECK_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        val notification = buildNotification()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        // Schedule initial and recurring permission checks
        handler.removeCallbacks(permissionCheckRunnable)
        handler.postDelayed(permissionCheckRunnable, INITIAL_DELAY_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Tell Android to recreate the service if killed under memory pressure
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Restart foreground service immediately if user swipes the app from Recents
        val restartIntent = Intent(applicationContext, MonitorForegroundService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            applicationContext.startForegroundService(restartIntent)
        } else {
            applicationContext.startService(restartIntent)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        handler.removeCallbacks(permissionCheckRunnable)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Device Protection Service",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps parental supervision active"
                setShowBadge(false)
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Protection Active")
            .setContentText("Parental supervision is running")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}