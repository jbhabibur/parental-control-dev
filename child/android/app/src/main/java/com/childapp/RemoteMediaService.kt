package com.childapp

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.graphics.PixelFormat
import android.hardware.camera2.*
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class RemoteMediaService : Service() {

    companion object {
        private const val CHANNEL_ID = "child_remote_media_channel"
        private const val NOTIF_ID = 4102

        const val ACTION_START_CAMERA = "com.childapp.action.START_CAMERA"
        const val ACTION_SWITCH_CAMERA = "com.childapp.action.SWITCH_CAMERA"
        const val ACTION_START_MIRRORING = "com.childapp.action.START_MIRRORING"
        const val ACTION_STOP = "com.childapp.action.STOP_REMOTE_MEDIA"

        private val networkExecutor = Executors.newSingleThreadExecutor()

        @Volatile
        var activeSessionId: String = ""

        @Volatile
        var lastRequestedSessionId: String = ""

        @Volatile
        var activeType: String = ""

        fun startCamera(context: Context, sessionId: String, deviceId: String, facing: String = "BACK") {
            lastRequestedSessionId = sessionId
            val intent = Intent(context, RemoteMediaService::class.java).apply {
                action = ACTION_START_CAMERA
                putExtra("sessionId", sessionId)
                putExtra("deviceId", deviceId)
                putExtra("cameraFacing", facing)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (e: Exception) {
                reportStatusAsync(context, deviceId, sessionId, "FAILED", "Cannot start camera service: ${e.message}")
            }
        }

        fun switchCamera(context: Context, sessionId: String, deviceId: String, facing: String) {
            val intent = Intent(context, RemoteMediaService::class.java).apply {
                action = ACTION_SWITCH_CAMERA
                putExtra("sessionId", sessionId)
                putExtra("deviceId", deviceId)
                putExtra("cameraFacing", facing)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun requestScreenMirroring(context: Context, sessionId: String, deviceId: String) {
            lastRequestedSessionId = sessionId
            try {
                val intent = Intent(context, ScreenCaptureConsentActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    putExtra("sessionId", sessionId)
                    putExtra("deviceId", deviceId)
                }
                context.startActivity(intent)
            } catch (e: Exception) {
                reportStatusAsync(context, deviceId, sessionId, "FAILED", "Cannot open screen capture consent: ${e.message}")
            }
        }

        fun startScreenMirroring(
            context: Context,
            sessionId: String,
            deviceId: String,
            resultCode: Int,
            projectionData: Intent
        ) {
            val intent = Intent(context, RemoteMediaService::class.java).apply {
                action = ACTION_START_MIRRORING
                putExtra("sessionId", sessionId)
                putExtra("deviceId", deviceId)
                putExtra("resultCode", resultCode)
                putExtra("projectionData", projectionData)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, RemoteMediaService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }

        fun reportStatusAsync(
            context: Context,
            deviceId: String,
            sessionId: String,
            status: String,
            errorMessage: String? = null
        ) {
            networkExecutor.execute {
                try {
                    PolicyStore.ensureInitialized(context)
                    val baseUrl = PolicyStore.getServerBaseUrl(context)
                    val hwId = PolicyStore.hardwareId
                    val targetId = deviceId.ifBlank { PolicyStore.childDeviceId }.ifBlank { PolicyStore.hardwareId }
                    if (targetId.isBlank()) return@execute

                    val payload = JSONObject().apply {
                        put("sessionId", sessionId)
                        put("hardwareId", hwId)
                        put("status", status)
                        if (!errorMessage.isNullOrBlank()) put("errorMessage", errorMessage)
                    }
                    postJson("$baseUrl/remote-media/$targetId/status", payload)
                } catch (_: Exception) {
                }
            }
        }

        private fun postJson(urlStr: String, body: JSONObject) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 5000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("Accept", "application/json")
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                    it.write(body.toString())
                    it.flush()
                }
                conn.responseCode
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
    }

    private var bgThread: HandlerThread? = null
    private var bgHandler: Handler? = null

    private var cameraDevice: CameraDevice? = null
    private var cameraCaptureSession: CameraCaptureSession? = null
    private var cameraImageReader: ImageReader? = null
    private var currentFacing: String = "BACK"

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var screenImageReader: ImageReader? = null

    private var currentDeviceId: String = ""
    private var lastFrameSentMs: Long = 0L
    private val isSendingFrame = java.util.concurrent.atomic.AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        bgThread = HandlerThread("RemoteMediaBg").apply { start() }
        bgHandler = Handler(bgThread!!.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                cleanupAll()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_START_CAMERA -> {
                val sid = intent.getStringExtra("sessionId") ?: ""
                val did = intent.getStringExtra("deviceId") ?: PolicyStore.childDeviceId
                val facing = intent.getStringExtra("cameraFacing") ?: "BACK"
                activeSessionId = sid
                activeType = "REMOTE_CAMERA"
                currentDeviceId = did
                currentFacing = facing
                startForegroundWithType(true)
                cleanupScreenProjection()
                startCameraCapture(facing)
            }

            ACTION_SWITCH_CAMERA -> {
                val sid = intent.getStringExtra("sessionId") ?: activeSessionId
                val did = intent.getStringExtra("deviceId") ?: currentDeviceId
                val facing = intent.getStringExtra("cameraFacing") ?: "BACK"
                activeSessionId = sid
                currentDeviceId = did
                currentFacing = facing
                if (activeType == "REMOTE_CAMERA") {
                    cleanupCamera()
                    startCameraCapture(facing)
                }
            }

            ACTION_START_MIRRORING -> {
                val sid = intent.getStringExtra("sessionId") ?: ""
                val did = intent.getStringExtra("deviceId") ?: PolicyStore.childDeviceId
                val resultCode = intent.getIntExtra("resultCode", Activity.RESULT_CANCELED)
                @Suppress("DEPRECATION")
                val data: Intent? = intent.getParcelableExtra("projectionData")
                activeSessionId = sid
                activeType = "SCREEN_MIRRORING"
                currentDeviceId = did
                startForegroundWithType(false)
                cleanupCamera()
                if (resultCode == Activity.RESULT_OK && data != null) {
                    startScreenProjection(resultCode, data)
                } else {
                    reportStatusAsync(this, did, sid, "FAILED", "Missing MediaProjection grant.")
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun startForegroundWithType(isCamera: Boolean) {
        val notif = buildNotification(
            if (isCamera) "Remote Camera Active" else "Screen Mirroring Active"
        )
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val fgsType = if (isCamera) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                }
                startForeground(NOTIF_ID, notif, fgsType)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (e: Exception) {
            try {
                startForeground(NOTIF_ID, notif)
            } catch (_: Exception) {
            }
            if (!isCamera) {
                reportStatusAsync(
                    this,
                    currentDeviceId,
                    activeSessionId,
                    "FAILED",
                    "Background service restricted by Android: ${e.message}"
                )
            }
        }
    }

    private fun startCameraCapture(facing: String) {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            reportStatusAsync(this, currentDeviceId, activeSessionId, "FAILED", "Camera permission not granted on child device.")
            stopSelf()
            return
        }

        try {
            val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val targetLens = if (facing == "FRONT") {
                CameraCharacteristics.LENS_FACING_FRONT
            } else {
                CameraCharacteristics.LENS_FACING_BACK
            }
            var chosenId: String? = null
            for (cid in manager.cameraIdList) {
                val chars = manager.getCameraCharacteristics(cid)
                if (chars.get(CameraCharacteristics.LENS_FACING) == targetLens) {
                    chosenId = cid
                    break
                }
            }
            val finalCameraId = chosenId ?: manager.cameraIdList.firstOrNull()
            if (finalCameraId == null) {
                reportStatusAsync(this, currentDeviceId, activeSessionId, "FAILED", "No camera available on device.")
                stopSelf()
                return
            }

            val chars = manager.getCameraCharacteristics(finalCameraId)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val jpegSizes = map?.getOutputSizes(ImageFormat.JPEG) ?: emptyArray()
            val chosenSize = jpegSizes
                .filter { it.width >= 480 && it.height >= 360 }
                .minByOrNull { it.width * it.height }
                ?: jpegSizes.lastOrNull()
                ?: android.util.Size(640, 480)

            cameraImageReader = ImageReader.newInstance(
                chosenSize.width,
                chosenSize.height,
                ImageFormat.JPEG,
                2
            ).apply {
                setOnImageAvailableListener({ reader ->
                    val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                    try {
                        val now = System.currentTimeMillis()
                        if (now - lastFrameSentMs < 65L || isSendingFrame.get()) {
                            return@setOnImageAvailableListener
                        }
                        lastFrameSentMs = now
                        val buffer = image.planes[0].buffer
                        val bytes = ByteArray(buffer.remaining())
                        buffer.get(bytes)
                        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                        sendFrameAsync("REMOTE_CAMERA", b64, image.width, image.height)
                    } catch (_: Exception) {
                    } finally {
                        image.close()
                    }
                }, bgHandler)
            }

            manager.openCamera(finalCameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    cameraDevice = camera
                    val surface = cameraImageReader?.surface ?: return
                    try {
                        @Suppress("DEPRECATION")
                        camera.createCaptureSession(
                            listOf(surface),
                            object : CameraCaptureSession.StateCallback() {
                                override fun onConfigured(session: CameraCaptureSession) {
                                    cameraCaptureSession = session
                                    try {
                                        val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                                            addTarget(surface)
                                            set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO)
                                            set(CaptureRequest.JPEG_QUALITY, 60.toByte())
                                        }.build()
                                        session.setRepeatingRequest(req, null, bgHandler)
                                        reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "ACTIVE")
                                    } catch (e: Exception) {
                                        reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "FAILED", e.message)
                                    }
                                }

                                override fun onConfigureFailed(session: CameraCaptureSession) {
                                    reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "FAILED", "Camera session configuration failed.")
                                }
                            },
                            bgHandler
                        )
                    } catch (e: Exception) {
                        reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "FAILED", e.message)
                    }
                }

                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    cameraDevice = null
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    cameraDevice = null
                    reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "FAILED", "Camera error code: $error")
                }
            }, bgHandler)
        } catch (e: Exception) {
            reportStatusAsync(this, currentDeviceId, activeSessionId, "FAILED", e.message)
        }
    }

    private fun startScreenProjection(resultCode: Int, data: Intent) {
        try {
            val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mediaProjection = mpm.getMediaProjection(resultCode, data)
            if (mediaProjection == null) {
                reportStatusAsync(this, currentDeviceId, activeSessionId, "FAILED", "Unable to start MediaProjection.")
                stopSelf()
                return
            }

            // Android 14+ (API 34+) requires registering a MediaProjection.Callback before createVirtualDisplay
            mediaProjection?.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    cleanupScreenProjection()
                    reportStatusAsync(this@RemoteMediaService, currentDeviceId, activeSessionId, "ENDED")
                    stopSelf()
                }
            }, bgHandler)

            val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getMetrics(metrics)
            val width = 540
            val height = maxOf(720, (540 * metrics.heightPixels) / maxOf(1, metrics.widthPixels))
            val density = metrics.densityDpi

            screenImageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2).apply {
                setOnImageAvailableListener({ reader ->
                    val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                    try {
                        val now = System.currentTimeMillis()
                        if (now - lastFrameSentMs < 75L || isSendingFrame.get()) {
                            return@setOnImageAvailableListener
                        }
                        lastFrameSentMs = now
                        val plane = image.planes[0]
                        val buffer = plane.buffer
                        val pixelStride = plane.pixelStride
                        val rowStride = plane.rowStride
                        val rowPadding = rowStride - pixelStride * width
                        val bmp = Bitmap.createBitmap(
                            width + rowPadding / pixelStride,
                            height,
                            Bitmap.Config.ARGB_8888
                        )
                        bmp.copyPixelsFromBuffer(buffer)
                        val cropped = Bitmap.createBitmap(bmp, 0, 0, width, height)
                        bmp.recycle()

                        val baos = ByteArrayOutputStream()
                        cropped.compress(Bitmap.CompressFormat.JPEG, 48, baos)
                        cropped.recycle()
                        val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                        sendFrameAsync("SCREEN_MIRRORING", b64, width, height)
                    } catch (_: Exception) {
                    } finally {
                        image.close()
                    }
                }, bgHandler)
            }

            virtualDisplay = mediaProjection?.createVirtualDisplay(
                "ChildScreenMirror",
                width,
                height,
                density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                screenImageReader?.surface,
                null,
                bgHandler
            )
            reportStatusAsync(this, currentDeviceId, activeSessionId, "ACTIVE")
        } catch (e: Exception) {
            reportStatusAsync(this, currentDeviceId, activeSessionId, "FAILED", e.message)
        }
    }

    private fun sendFrameAsync(type: String, frameBase64: String, width: Int, height: Int) {
        val sid = activeSessionId
        val did = currentDeviceId.ifBlank { PolicyStore.childDeviceId }.ifBlank { PolicyStore.hardwareId }
        if (did.isBlank()) return
        if (!isSendingFrame.compareAndSet(false, true)) return
        networkExecutor.execute {
            try {
                PolicyStore.ensureInitialized(this)
                val baseUrl = PolicyStore.getServerBaseUrl(this)
                val payload = JSONObject().apply {
                    put("sessionId", sid)
                    put("hardwareId", PolicyStore.hardwareId)
                    put("type", type)
                    put("frameBase64", frameBase64)
                    put("width", width)
                    put("height", height)
                }
                postJson("$baseUrl/remote-media/$did/frame", payload)
            } catch (_: Exception) {
            } finally {
                isSendingFrame.set(false)
            }
        }
    }

    private fun cleanupCamera() {
        try {
            cameraCaptureSession?.close()
            cameraCaptureSession = null
        } catch (_: Exception) {}
        try {
            cameraDevice?.close()
            cameraDevice = null
        } catch (_: Exception) {}
        try {
            cameraImageReader?.close()
            cameraImageReader = null
        } catch (_: Exception) {}
    }

    private fun cleanupScreenProjection() {
        try {
            virtualDisplay?.release()
            virtualDisplay = null
        } catch (_: Exception) {}
        try {
            screenImageReader?.close()
            screenImageReader = null
        } catch (_: Exception) {}
        try {
            mediaProjection?.stop()
            mediaProjection = null
        } catch (_: Exception) {}
    }

    private fun cleanupAll() {
        cleanupCamera()
        cleanupScreenProjection()
        activeSessionId = ""
        activeType = ""
    }

    override fun onDestroy() {
        cleanupAll()
        try {
            bgThread?.quitSafely()
        } catch (_: Exception) {}
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Parent Remote Monitoring",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(title: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText("Live session active for Parent supervision")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}
