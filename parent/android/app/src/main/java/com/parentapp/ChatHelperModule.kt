package com.parentapp

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.firebase.messaging.FirebaseMessaging
import java.io.File
import java.io.FileOutputStream

class ChatHelperModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val PICK_IMAGE_REQUEST = 49123

        // Must stay below the server limit (5 MB) — leave headroom.
        private const val MAX_UPLOAD_BYTES = 4L * 1024 * 1024
        private const val MAX_IMAGE_DIMENSION = 1600
    }

    private var pickerPromise: Promise? = null

    private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != PICK_IMAGE_REQUEST) return
            val promise = pickerPromise ?: return
            pickerPromise = null

            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                promise.resolve(null)
                return
            }

            // Decode / compress off the UI thread.
            Thread {
                try {
                    val (file, mimeType) = prepareImageForUpload(uri)
                    val result = Arguments.createMap().apply {
                        putString("uri", "file://${file.absolutePath}")
                        putString("name", file.name)
                        putString("type", mimeType)
                        putDouble("size", file.length().toDouble())
                    }
                    promise.resolve(result)
                } catch (e: Exception) {
                    promise.reject("PICK_IMAGE_ERROR", e.message ?: "Could not read selected image", e)
                }
            }.start()
        }
    }

    init {
        reactContext.addActivityEventListener(activityEventListener)
        ChatNotifier.ensureChannels(reactContext)
        ChatNotifier.openChatListener = { childDeviceId -> emitEvent("chatOpenRequested", childDeviceId) }
        ChatNotifier.pushTokenListener = { token -> emitEvent("chatPushTokenChanged", token) }
    }

    override fun getName(): String = "ChatHelperModule"

    private fun emitEvent(name: String, value: String) {
        try {
            if (!reactContext.hasActiveReactInstance()) return
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(name, value)
        } catch (_: Exception) {
        }
    }

    // ==================== IMAGE PICKING ====================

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
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivityForResult(Intent.createChooser(intent, "Select Image"), PICK_IMAGE_REQUEST)
        } catch (e: Exception) {
            pickerPromise = null
            promise.reject("PICK_INTENT_ERROR", e.message, e)
        }
    }

    /**
     * Copies the picked image into cache as an upload-safe file:
     *  - small GIFs are kept as-is (animation preserved)
     *  - everything else (HEIC, large camera photos, PNG...) is resized to
     *    max 1600px, EXIF-rotated and re-encoded as JPEG under the size limit.
     */
    private fun prepareImageForUpload(uri: Uri): Pair<File, String> {
        val resolver = reactContext.contentResolver
        val mimeType = resolver.getType(uri) ?: "image/jpeg"
        val ts = System.currentTimeMillis()

        if (mimeType.equals("image/gif", ignoreCase = true)) {
            val gifFile = File(reactContext.cacheDir, "chat_$ts.gif")
            resolver.openInputStream(uri)?.use { input ->
                FileOutputStream(gifFile).use { output -> input.copyTo(output) }
            } ?: throw IllegalStateException("Unable to read selected image")
            if (gifFile.length() in 1..MAX_UPLOAD_BYTES) return gifFile to "image/gif"
            gifFile.delete()
        }

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        val boundsStream = resolver.openInputStream(uri)
            ?: throw IllegalStateException("Unable to read selected image")
        boundsStream.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw IllegalStateException("Unsupported image format")
        }

        var sampleSize = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sampleSize * 2) >= MAX_IMAGE_DIMENSION) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        var bitmap = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) }
            ?: throw IllegalStateException("Could not decode selected image")

        val longest = maxOf(bitmap.width, bitmap.height)
        if (longest > MAX_IMAGE_DIMENSION) {
            val scale = MAX_IMAGE_DIMENSION.toFloat() / longest
            val scaled = Bitmap.createScaledBitmap(
                bitmap,
                (bitmap.width * scale).toInt().coerceAtLeast(1),
                (bitmap.height * scale).toInt().coerceAtLeast(1),
                true,
            )
            if (scaled != bitmap) bitmap.recycle()
            bitmap = scaled
        }

        val orientation = try {
            resolver.openInputStream(uri)?.use {
                ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            } ?: ExifInterface.ORIENTATION_NORMAL
        } catch (_: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f); matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f); matrix.postScale(-1f, 1f)
            }
        }
        if (!matrix.isIdentity) {
            val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            if (rotated != bitmap) bitmap.recycle()
            bitmap = rotated
        }

        // JPEG has no alpha: flatten transparent PNG/WEBP onto white.
        if (bitmap.hasAlpha()) {
            val flat = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
            Canvas(flat).apply {
                drawColor(Color.WHITE)
                drawBitmap(bitmap, 0f, 0f, null)
            }
            bitmap.recycle()
            bitmap = flat
        }

        val outFile = File(reactContext.cacheDir, "chat_$ts.jpg")
        var quality = 85
        while (true) {
            FileOutputStream(outFile).use { out -> bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out) }
            if (outFile.length() <= MAX_UPLOAD_BYTES || quality <= 40) break
            quality -= 15
        }
        bitmap.recycle()

        if (outFile.length() > MAX_UPLOAD_BYTES) {
            outFile.delete()
            throw IllegalStateException("Image is too large to send")
        }
        return outFile to "image/jpeg"
    }

    // ==================== SOUND & NOTIFICATIONS ====================

    @ReactMethod
    fun playChatSound() {
        ChatNotifier.playIncomingSound(reactContext)
    }

    @ReactMethod
    fun showChatNotification(title: String?, body: String?, childDeviceId: String?, messageId: String?) {
        ChatNotifier.showMessageNotification(reactContext, title, body, childDeviceId, messageId)
    }

    @ReactMethod
    fun setChatSoundEnabled(enabled: Boolean) {
        ChatNotifier.setSoundEnabled(reactContext, enabled)
    }

    @ReactMethod
    fun getChatSoundEnabled(promise: Promise) {
        promise.resolve(ChatNotifier.isSoundEnabled(reactContext))
    }

    /** Called by ChatScreen on open/close so we don't notify for the chat on screen. */
    @ReactMethod
    fun setActiveChat(childDeviceId: String?) {
        ChatNotifier.activeChatChildId = childDeviceId?.takeIf { it.isNotBlank() }
    }

    /** Child device id from a tapped chat notification (null if none). */
    @ReactMethod
    fun consumePendingChatOpen(promise: Promise) {
        promise.resolve(ChatNotifier.consumePendingOpenChat())
    }

    /** FCM token, or null when Firebase isn't configured (google-services.json missing). */
    @ReactMethod
    fun getPushToken(promise: Promise) {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful && !task.result.isNullOrBlank()) {
                    ChatNotifier.savePushToken(reactContext, task.result)
                    promise.resolve(task.result)
                } else {
                    promise.resolve(ChatNotifier.getSavedPushToken(reactContext))
                }
            }
        } catch (_: Throwable) {
            promise.resolve(null)
        }
    }

    // Required by NativeEventEmitter on the JS side.
    @ReactMethod
    fun addListener(eventName: String) {
    }

    @ReactMethod
    fun removeListeners(count: Double) {
    }
}
