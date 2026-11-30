package com.childapp

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent

/**
 * Official Android DeviceAdminReceiver used when the Child device is provisioned
 * as a Device Owner (`adb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver`).
 *
 * Enables DevicePolicyManager.setUninstallBlocked(adminComponent, packageName, true/false)
 * across all Android uninstall entry points (Google Play Store, Xiaomi GetApps, Samsung Galaxy Store,
 * Realme App Market, Settings -> App Info, and third-party uninstallers).
 */
class ChildDeviceAdminReceiver : DeviceAdminReceiver() {

    companion object {
        fun getComponentName(context: Context): ComponentName {
            return ComponentName(context.applicationContext, ChildDeviceAdminReceiver::class.java)
        }
    }

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        PolicyStore.ensureInitialized(context)
        PolicyStore.enforceUninstallProtection(context)
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence? {
        PolicyStore.ensureInitialized(context)
        if (PolicyStore.childDeviceId.isNotBlank()) {
            return "Device Admin is locked by your Parent until this device is unbound."
        }
        return super.onDisableRequested(context, intent)
    }
}
