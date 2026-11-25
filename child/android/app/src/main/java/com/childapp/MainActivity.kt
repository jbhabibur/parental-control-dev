package com.childapp // Defines the app's package namespace

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.modules.core.DeviceEventManagerModule

class MainActivity : ReactActivity() {

    companion object {
        // Holds the latest block payload for cold-start retrieval from JS NativeModule
        var pendingBlockedPackage: String? = null
        var pendingBlockedAppName: String? = null
        var pendingBlockReason: String? = null

        fun clearPendingBlockData() {
            pendingBlockedPackage = null
            pendingBlockedAppName = null
            pendingBlockReason = null
        }
    }

    /**
     * Returns the name of the main component registered from JavaScript.
     */
    override fun getMainComponentName(): String = "ChildApp"

    /**
     * Returns the instance of the [ReactActivityDelegate].
     */
    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun onCreate(savedInstanceState: Bundle?) {
        // Pass null to prevent react-native-screens fragment restoration crash
        super.onCreate(null)
        handleBlockIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleBlockIntent(intent)
    }

    /**
     * Extracts BLOCKED_PACKAGE, BLOCKED_APP_NAME, and BLOCK_REASON from incoming intents
     * and dispatches an event to the React Native JS layer.
     */
    private fun handleBlockIntent(intent: Intent?) {
        if (intent == null) return

        val blockedPackage = intent.getStringExtra("BLOCKED_PACKAGE")
        val blockReason = intent.getStringExtra("BLOCK_REASON")

        if (!blockedPackage.isNullOrEmpty() && !blockReason.isNullOrEmpty()) {
            val appName = intent.getStringExtra("BLOCKED_APP_NAME") ?: resolveAppName(blockedPackage)

            // Store pending payload in case ReactHost is still initializing (cold start)
            pendingBlockedPackage = blockedPackage
            pendingBlockedAppName = appName
            pendingBlockReason = blockReason

            // Emit immediately if ReactContext is active (Bridgeless / New Architecture safe)
            val reactContext = try {
                reactHost?.currentReactContext
            } catch (_: Exception) {
                null
            }
            if (reactContext != null) {
                emitAppBlockedEvent(reactContext, blockedPackage, appName, blockReason)
            }

            // Clear extras so configuration changes do not re-trigger the modal
            intent.removeExtra("BLOCKED_PACKAGE")
            intent.removeExtra("BLOCK_REASON")
            intent.removeExtra("BLOCKED_APP_NAME")
        }
    }

    private fun emitAppBlockedEvent(
        reactContext: ReactContext,
        blockedPackage: String,
        appName: String,
        blockReason: String
    ) {
        try {
            val params = Arguments.createMap().apply {
                putString("blockedPackage", blockedPackage)
                putString("blockedAppName", appName)
                putString("blockReason", blockReason)
            }

            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onAppBlocked", params)
        } catch (_: Exception) {
        }
    }

    /**
     * Resolves a user-friendly application label from its package name.
     */
    private fun resolveAppName(packageName: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (e: Exception) {
            packageName
        }
    }
}