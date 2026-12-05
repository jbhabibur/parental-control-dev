package com.childapp

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream

class ChatHelperModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val PICK_IMAGE_REQUEST = 49124
        private const val CHAT_CHANNEL_ID = "child_chat_headsup_channel_v1"
        private const val CHAT_CHANNEL_NAME = "Parent Messages"
    }

    private var pickerPromise: Promise? = null

    private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != PICK_IMAGE_REQUEST) return
            val promise = pickerPromise ?: return
            pickerPromise = null

            if (resultCode != Activity.RESULT_OK || data?.data == null) {
                promise.resolve(null)
                return
            }

            try {
                val uri: Uri = data.data!!
                val resolver = reactContext.contentResolver
                val mimeType = resolver.getType(uri) ?: "image/jpeg"
                val ext = when {
                    mimeType.contains("png", true) -> ".png"
                    mimeType.contains("webp", true) -> ".webp"
                    mimeType.contains("gif", true) -> ".gif"
                    else -> ".jpg"
                }

                var fileName = "chat_${System.currentTimeMillis()}$ext"
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            val name = cursor.getString(idx)
                            if (!name.isNullOrBlank()) fileName = name
                        }
                    }
                }

                val cacheFile = File(reactContext.cacheDir, "chat_pick_${System.currentTimeMillis()}$ext")
                resolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(cacheFile).use { output ->
                        input.copyTo(output)
                    }
                } ?: throw IllegalStateException("Unable to read selected image")

                val result = Arguments.createMap().apply {
                    putString("uri", "file://${cacheFile.absolutePath}")
                    putString("name", fileName)
                    putString("type", mimeType)
                }
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("PICK_IMAGE_ERROR", e.message, e)
            }
        }
    }

    init {
        reactContext.addActivityEventListener(activityEventListener)
    }

    override fun getName(): String = "ChatHelperModule"

    @ReactMethod
    fun pickImage(promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity is null")
            return
        }
        pickerPromise?.resolve(null)
        pickerPromise = promise

        try {
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                type = "image/*"
                addCategory(Intent.CATEGORY_OPENABLE)
            }
            activity.startActivityForResult(Intent.createChooser(intent, "Select Image"), PICK_IMAGE_REQUEST)
        } catch (e: Exception) {
            pickerPromise = null
            promise.reject("PICK_INTENT_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun playChatSound() {
        try {
            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val ringtone = RingtoneManager.getRingtone(reactContext, soundUri)
            ringtone?.play()
        } catch (_: Exception) {
        }
    }

    @ReactMethod
    fun showChatNotification(title: String, body: String, childDeviceId: String?) {
        try {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val existing = nm.getNotificationChannel(CHAT_CHANNEL_ID)
                if (existing == null) {
                    val channel = NotificationChannel(
                        CHAT_CHANNEL_ID,
                        CHAT_CHANNEL_NAME,
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Heads-up notifications for incoming messages from Parent"
                        enableVibration(true)
                        vibrationPattern = longArrayOf(0, 220, 120, 220)
                        setShowBadge(true)
                        val attrs = AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                        setSound(soundUri, attrs)
                    }
                    nm.createNotificationChannel(channel)
                }
            }

            val launchIntent = Intent(reactContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (!childDeviceId.isNullOrBlank()) {
                    putExtra("chatChildDeviceId", childDeviceId)
                }
            }

            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }

            val pendingIntent = PendingIntent.getActivity(
                reactContext,
                (childDeviceId ?: "child_chat").hashCode(),
                launchIntent,
                pendingFlags
            )

            val notification = NotificationCompat.Builder(reactContext, CHAT_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(title.ifBlank { "Parent Message" })
                .setContentText(body.ifBlank { "Sent a message" })
                .setStyle(NotificationCompat.BigTextStyle().bigText(body.ifBlank { "Sent a message" }))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setSound(soundUri)
                .setVibrate(longArrayOf(0, 220, 120, 220))
                .setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(pendingIntent)
                .build()

            val notifId = 5200 + ((childDeviceId ?: "child_chat").hashCode() and 0x0FFF)
            nm.notify(notifId, notification)
        } catch (_: Exception) {
        }
    }
}
