package com.parentapp

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives data-only chat pushes from the server. Runs even when the app is
 * in background or was swiped away, and shows a heads-up notification.
 */
class ChatMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        if (data["type"] != "chat_message") return
        if (data["senderRole"] != ChatNotifier.INCOMING_SENDER_ROLE) return

        ChatNotifier.showMessageNotification(
            applicationContext,
            data["title"],
            data["body"],
            data["childDeviceId"],
            data["messageId"],
        )
    }

    override fun onNewToken(token: String) {
        ChatNotifier.savePushToken(applicationContext, token)
        try {
            ChatNotifier.pushTokenListener?.invoke(token)
        } catch (_: Exception) {
        }
    }
}
