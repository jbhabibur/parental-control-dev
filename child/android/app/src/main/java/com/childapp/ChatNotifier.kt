package com.childapp

import android.Manifest
import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Process
import androidx.core.app.NotificationCompat

/**
 * Single place for chat alerts: heads-up notification, in-chat sound and the
 * user's "message sound" preference. Used by the JS bridge (socket path, app
 * alive) and by ChatMessagingService (FCM path, app background / killed).
 */
object ChatNotifier {
    private const val PREFS = "chat_settings"
    private const val KEY_SOUND_ENABLED = "sound_enabled"
    private const val KEY_PUSH_TOKEN = "push_token"

    // Channel sound can't be changed after creation, so keep one channel per mode.
    private const val CHANNEL_SOUND = "child_chat_sound_v2"
    private const val CHANNEL_SILENT = "child_chat_silent_v2"
    private const val LEGACY_CHANNEL = "child_chat_headsup_channel_v1"
    private const val CHANNEL_NAME_SOUND = "Parent Messages"
    private const val CHANNEL_NAME_SILENT = "Parent Messages (Silent)"
    private const val DEFAULT_TITLE = "Parent Message"
    private const val NOTIFICATION_ID_BASE = 5200

    // Only alert for messages coming from the other side.
    const val INCOMING_SENDER_ROLE = "PARENT"
    const val EXTRA_CHAT_CHILD_ID = "chatChildDeviceId"

    @Volatile var activeChatChildId: String? = null
    @Volatile var openChatListener: ((String) -> Unit)? = null
    @Volatile var pushTokenListener: ((String) -> Unit)? = null
    @Volatile private var pendingOpenChatId: String? = null

    private val recentMessageIds = object : LinkedHashMap<String, Boolean>(64, 0.75f, false) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?): Boolean = size > 200
    }

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isSoundEnabled(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_SOUND_ENABLED, true)

    fun setSoundEnabled(ctx: Context, enabled: Boolean) {
        prefs(ctx).edit().putBoolean(KEY_SOUND_ENABLED, enabled).apply()
    }

    fun savePushToken(ctx: Context, token: String) {
        prefs(ctx).edit().putString(KEY_PUSH_TOKEN, token).apply()
    }

    fun getSavedPushToken(ctx: Context): String? = prefs(ctx).getString(KEY_PUSH_TOKEN, null)

    fun requestOpenChat(childDeviceId: String) {
        pendingOpenChatId = childDeviceId
        try {
            openChatListener?.invoke(childDeviceId)
        } catch (_: Exception) {
        }
    }

    fun consumePendingOpenChat(): String? {
        val id = pendingOpenChatId
        pendingOpenChatId = null
        return id
    }

    fun isAppInForeground(ctx: Context): Boolean {
        return try {
            val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val pid = Process.myPid()
            am.runningAppProcesses?.any {
                it.pid == pid && it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            } ?: false
        } catch (_: Exception) {
            false
        }
    }

    fun playIncomingSound(ctx: Context) {
        if (!isSoundEnabled(ctx)) return
        try {
            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            RingtoneManager.getRingtone(ctx.applicationContext, soundUri)?.play()
        } catch (_: Exception) {
        }
    }

    fun ensureChannels(ctx: Context) {
        val nm = ctx.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureChannels(nm)
    }

    private fun ensureChannels(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            if (nm.getNotificationChannel(LEGACY_CHANNEL) != null) {
                nm.deleteNotificationChannel(LEGACY_CHANNEL)
            }
        } catch (_: Exception) {
        }

        if (nm.getNotificationChannel(CHANNEL_SOUND) == null) {
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_SOUND, CHANNEL_NAME_SOUND, NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Heads-up notifications for incoming chat messages"
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0, 220, 120, 220)
                    setShowBadge(true)
                    lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
                    setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), attrs)
                },
            )
        }

        if (nm.getNotificationChannel(CHANNEL_SILENT) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_SILENT, CHANNEL_NAME_SILENT, NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Heads-up chat notifications when message sound is turned off"
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0, 220, 120, 220)
                    setShowBadge(true)
                    lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
                    setSound(null, null)
                },
            )
        }
    }

    /**
     * Shows a heads-up notification. Returns false when skipped (duplicate
     * message, user is already looking at this chat, or no permission).
     */
    fun showMessageNotification(
        ctx: Context,
        title: String?,
        body: String?,
        childDeviceId: String?,
        messageId: String?,
    ): Boolean {
        val appCtx = ctx.applicationContext

        if (!messageId.isNullOrBlank()) {
            synchronized(recentMessageIds) {
                if (recentMessageIds.containsKey(messageId)) return false
                recentMessageIds[messageId] = true
            }
        }

        if (!childDeviceId.isNullOrBlank() &&
            childDeviceId == activeChatChildId &&
            isAppInForeground(appCtx)
        ) {
            return false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }

        return try {
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm)

            val soundEnabled = isSoundEnabled(appCtx)
            val channelId = if (soundEnabled) CHANNEL_SOUND else CHANNEL_SILENT
            val safeTitle = title?.takeIf { it.isNotBlank() } ?: DEFAULT_TITLE
            val safeBody = body?.takeIf { it.isNotBlank() } ?: "Sent a message"
            val key = childDeviceId?.takeIf { it.isNotBlank() } ?: "chat"

            val launchIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (!childDeviceId.isNullOrBlank()) putExtra(EXTRA_CHAT_CHILD_ID, childDeviceId)
            }
            val pendingIntent = PendingIntent.getActivity(
                appCtx,
                key.hashCode(),
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = NotificationCompat.Builder(appCtx, channelId)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(NotificationCompat.BigTextStyle().bigText(safeBody))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVibrate(longArrayOf(0, 220, 120, 220))
                .setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(pendingIntent)

            // Pre-O devices: sound is controlled per notification.
            if (soundEnabled) {
                builder.setDefaults(NotificationCompat.DEFAULT_ALL)
                builder.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
            } else {
                builder.setDefaults(NotificationCompat.DEFAULT_VIBRATE or NotificationCompat.DEFAULT_LIGHTS)
            }

            nm.notify(NOTIFICATION_ID_BASE + (key.hashCode() and 0x0FFF), builder.build())
            true
        } catch (_: Exception) {
            false
        }
    }
}
