package com.childapp

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

object BlockOverlayManager {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val networkExecutor = Executors.newSingleThreadExecutor()

    @Volatile
    private var windowManager: WindowManager? = null

    @Volatile
    private var overlayView: View? = null

    @Volatile
    private var currentBlockedPkg: String? = null

    @Volatile
    private var suppressUntilTimestamp: Long = 0L

    fun isShowing(): Boolean {
        return overlayView != null && currentBlockedPkg != null
    }

    fun isShowingFor(packageName: String): Boolean {
        return overlayView != null && currentBlockedPkg == packageName
    }

    fun show(
        context: Context,
        blockedPackage: String,
        appName: String,
        reason: String
    ) {
        if (System.currentTimeMillis() < suppressUntilTimestamp) {
            return
        }

        val appContext = context.applicationContext

        mainHandler.post {
            if (System.currentTimeMillis() < suppressUntilTimestamp) {
                return@post
            }

            if (overlayView != null && currentBlockedPkg == blockedPackage) {
                Log.d("AppBlocker", "Overlay already visible for $blockedPackage")
                return@post
            }

            removeOverlayImmediate()

            val isAccessibility = context is AccessibilityService

            val layoutType = when {
                isAccessibility && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1 -> {
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
                }
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                }
                else -> {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_PHONE
                }
            }

            val targetContext = if (isAccessibility) context else appContext
            val wm = targetContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val screenWidth = targetContext.resources.displayMetrics.widthPixels

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                layoutType,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_FULLSCREEN,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.CENTER
                softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            }

            val rootLayout = FrameLayout(targetContext).apply {
                setBackgroundColor(Color.parseColor("#F2111827"))
                isClickable = true
                isFocusable = true
                isFocusableInTouchMode = true
            }

            val card = LinearLayout(targetContext).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(52, 56, 52, 48)
                elevation = 24f
                background = GradientDrawable().apply {
                    setColor(Color.WHITE)
                    cornerRadius = 40f
                }
            }

            val iconText = TextView(targetContext).apply {
                text = "🔒"
                textSize = 40f
                gravity = Gravity.CENTER
            }

            val titleText = TextView(targetContext).apply {
                text = when (reason) {
                    "INSTALL_BLOCKED" -> "App Installation Blocked"
                    "UNINSTALL_BLOCKED" -> "Uninstall & Tamper Blocked"
                    else -> "$appName is Locked"
                }
                textSize = 20f
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.parseColor("#111827"))
                gravity = Gravity.CENTER
                setPadding(0, 20, 0, 10)
            }

            val descText = TextView(targetContext).apply {
                text = when (reason) {
                    "INSTALL_BLOCKED" ->
                        "Installing apps requires Parent approval. Send a request right here."
                    "UNINSTALL_BLOCKED" ->
                        "Modifying Parental Control settings requires Parent approval."
                    else ->
                        "This app is restricted by your Parent. Send a request directly from here."
                }
                textSize = 13.5f
                setTextColor(Color.parseColor("#4B5563"))
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, 28)
            }

            val noteInput = EditText(targetContext).apply {
                hint = "Optional note for Parent (e.g. For study)..."
                setHintTextColor(Color.parseColor("#9CA3AF"))
                setTextColor(Color.parseColor("#111827"))
                textSize = 13.5f
                maxLines = 2
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                imeOptions = EditorInfo.IME_ACTION_DONE
                setPadding(32, 24, 32, 24)
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#F9FAFB"))
                    cornerRadius = 22f
                    setStroke(2, Color.parseColor("#D1D5DB"))
                }
            }

            val statusText = TextView(targetContext).apply {
                visibility = View.GONE
                textSize = 13.5f
                setTypeface(null, Typeface.BOLD)
                gravity = Gravity.CENTER
                setPadding(0, 16, 0, 8)
            }

            val requestBtn = Button(targetContext).apply {
                text = "Ask Parent for Permission"
                textSize = 14.5f
                isAllCaps = false
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#477A5B"))
                    cornerRadius = 24f
                }
                setPadding(36, 24, 36, 24)
            }

            requestBtn.setOnClickListener {
                val note = noteInput.text?.toString()?.trim() ?: ""
                requestBtn.isEnabled = false
                requestBtn.text = "Sending Request..."
                noteInput.isEnabled = false

                sendPermissionRequestInBackground(
                    context = appContext,
                    blockedPackage = blockedPackage,
                    appName = appName,
                    reason = reason,
                    note = note
                ) { success, message ->
                    mainHandler.post {
                        if (success) {
                            requestBtn.text = "Request Sent ✓"
                            requestBtn.background = GradientDrawable().apply {
                                setColor(Color.parseColor("#16A34A"))
                                cornerRadius = 24f
                            }
                            statusText.text = "✅ Request sent! Tap 'Back to Home' below."
                            statusText.setTextColor(Color.parseColor("#15803D"))
                            statusText.visibility = View.VISIBLE
                        } else {
                            requestBtn.isEnabled = true
                            requestBtn.text = "Retry Request"
                            noteInput.isEnabled = true
                            statusText.text = "⚠️ $message"
                            statusText.setTextColor(Color.parseColor("#DC2626"))
                            statusText.visibility = View.VISIBLE
                        }
                    }
                }
            }

            val homeBtn = Button(targetContext).apply {
                text = "Back to Home"
                textSize = 14f
                isAllCaps = false
                setTextColor(Color.parseColor("#374151"))
                setBackgroundColor(Color.TRANSPARENT)
                setPadding(24, 20, 24, 8)

                setOnClickListener {
                    suppressUntilTimestamp = System.currentTimeMillis() + 1500L
                    removeOverlayImmediate()

                    if (context is AccessibilityService) {
                        context.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
                    } else {
                        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                            addCategory(Intent.CATEGORY_HOME)
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK
                        }
                        appContext.startActivity(homeIntent)
                    }
                }
            }

            card.addView(iconText)
            card.addView(titleText)
            card.addView(descText)

            card.addView(
                noteInput,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    bottomMargin = 24
                }
            )

            card.addView(
                requestBtn,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            )

            card.addView(statusText)

            card.addView(
                homeBtn,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = 12
                }
            )

            val cardWidth = (screenWidth * 0.88).toInt()
            val cardParams = FrameLayout.LayoutParams(
                cardWidth,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )

            rootLayout.addView(card, cardParams)

            try {
                wm.addView(rootLayout, params)
                windowManager = wm
                overlayView = rootLayout
                currentBlockedPkg = blockedPackage
                Log.d("AppBlocker", "Inline overlay displayed: $blockedPackage")
            } catch (e: Exception) {
                Log.e("AppBlocker", "Primary overlay failed", e)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Settings.canDrawOverlays(appContext)) {
                    try {
                        params.type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        val fallbackWm = appContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                        fallbackWm.addView(rootLayout, params)
                        windowManager = fallbackWm
                        overlayView = rootLayout
                        currentBlockedPkg = blockedPackage
                        return@post
                    } catch (e2: Exception) {
                        Log.e("AppBlocker", "Fallback overlay failed", e2)
                    }
                }

                overlayView = null
                currentBlockedPkg = null
                windowManager = null
            }
        }
    }

    private fun sendPermissionRequestInBackground(
        context: Context,
        blockedPackage: String,
        appName: String,
        reason: String,
        note: String,
        callback: (Boolean, String) -> Unit
    ) {
        networkExecutor.execute {
            try {
                val prefs = context.getSharedPreferences("ParentalControlRules", Context.MODE_PRIVATE)
                val baseUrl = prefs.getString("apiBaseUrl", "")?.trimEnd('/') ?: ""
                val hardwareId = prefs.getString("hardwareId", "") ?: ""
                val childDeviceId = prefs.getString("childDeviceId", "") ?: ""

                if (baseUrl.isEmpty() || (hardwareId.isEmpty() && childDeviceId.isEmpty())) {
                    callback(false, "Device not synced yet. Open Child App once.")
                    return@execute
                }

                val requestType = when (reason) {
                    "INSTALL_BLOCKED" -> "APP_INSTALL"
                    "UNINSTALL_BLOCKED" -> "APP_UNINSTALL"
                    else -> "APP_ACCESS"
                }

                val endpoint = URL("$baseUrl/device/permission-request")
                val conn = (endpoint.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                }

                val jsonBody = JSONObject().apply {
                    if (childDeviceId.isNotEmpty()) put("childDeviceId", childDeviceId)
                    if (hardwareId.isNotEmpty()) put("hardwareId", hardwareId)
                    put("type", requestType)
                    put("packageName", blockedPackage)
                    put("appName", appName)
                    if (note.isNotEmpty()) put("reason", note)
                }

                OutputStreamWriter(conn.outputStream).use { writer ->
                    writer.write(jsonBody.toString())
                    writer.flush()
                }

                val responseCode = conn.responseCode
                conn.disconnect()

                if (responseCode in 200..299) {
                    Log.d("AppBlocker", "Inline permission request sent ($responseCode)")
                    callback(true, "Sent")
                } else {
                    Log.e("AppBlocker", "Inline permission request failed: HTTP $responseCode")
                    callback(false, "Server error ($responseCode)")
                }
            } catch (e: Exception) {
                Log.e("AppBlocker", "Network error sending inline request", e)
                callback(false, "Network error. Check internet.")
            }
        }
    }

    fun dismiss() {
        mainHandler.post {
            removeOverlayImmediate()
        }
    }

    private fun removeOverlayImmediate() {
        val oldView = overlayView
        val oldWindowManager = windowManager

        try {
            if (oldView != null && oldWindowManager != null) {
                if (oldView.isAttachedToWindow) {
                    oldWindowManager.removeViewImmediate(oldView)
                }
            }
        } catch (e: Exception) {
            Log.e("AppBlocker", "Overlay removal error", e)
        } finally {
            overlayView = null
            currentBlockedPkg = null
            windowManager = null
            Log.d("AppBlocker", "Overlay dismissed")
        }
    }
}