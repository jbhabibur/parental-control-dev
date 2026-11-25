package com.childapp // Defines the app's package namespace

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

class MyDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        return "Warning: Deactivating Device Admin will notify the parent immediately."
    }
}