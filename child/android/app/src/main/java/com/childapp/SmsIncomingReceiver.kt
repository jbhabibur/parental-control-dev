package com.childapp

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

class SmsIncomingReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return

        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        val sender = messages[0].displayOriginatingAddress ?: "Unknown Sender"
        val fullBody = messages.joinToString(separator = "") { it.messageBody ?: "" }

        if (fullBody.isNotBlank()) {
            SmsNotificationHelper.showSmsFloatingNotification(
                context = context.applicationContext,
                sender = sender,
                body = fullBody
            )
        }
    }
}