package com.childapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

class ScreenCaptureConsentActivity : Activity() {
    companion object {
        private const val REQ_CODE_CAPTURE = 9101
    }

    private var sessionId: String = ""
    private var deviceId: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sessionId = intent.getStringExtra("sessionId") ?: ""
        deviceId = intent.getStringExtra("deviceId") ?: ""

        try {
            val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            startActivityForResult(mpm.createScreenCaptureIntent(), REQ_CODE_CAPTURE)
        } catch (_: Exception) {
            finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_CODE_CAPTURE && resultCode == RESULT_OK && data != null) {
            RemoteMediaService.startScreenMirroring(
                context = applicationContext,
                sessionId = sessionId,
                deviceId = deviceId,
                resultCode = resultCode,
                projectionData = data
            )
        } else {
            RemoteMediaService.reportStatusAsync(
                context = applicationContext,
                deviceId = deviceId,
                sessionId = sessionId,
                status = "FAILED",
                errorMessage = "Screen capture permission denied on child device."
            )
        }
        finish()
    }
}
