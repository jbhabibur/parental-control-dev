package com.parentapp

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "ParentApp"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    handleChatNotificationIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleChatNotificationIntent(intent)
  }

  // Chat heads-up notification tapped -> ask JS to open that chat.
  private fun handleChatNotificationIntent(intent: Intent?) {
    val childDeviceId = intent?.getStringExtra(ChatNotifier.EXTRA_CHAT_CHILD_ID)
    if (!childDeviceId.isNullOrBlank()) {
      intent.removeExtra(ChatNotifier.EXTRA_CHAT_CHILD_ID)
      ChatNotifier.requestOpenChat(childDeviceId)
    }
  }
}
