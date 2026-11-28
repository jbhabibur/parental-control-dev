package com.safebrowser

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context

/**
 * DeviceAdminReceiver for SafeBrowser standalone mode (when Child App is not installed).
 * Prevents uninstallation until Parent unbinds the device.
 */
class SafeBrowserDeviceAdminReceiver : DeviceAdminReceiver() {
    companion object {
        fun getComponentName(context: Context): ComponentName {
            return ComponentName(context.applicationContext, SafeBrowserDeviceAdminReceiver::class.java)
        }
    }
}
