package com.safebrowser

import android.content.Context
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class SafeBrowserLinkModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val PREFS_NAME = "safebrowser_link_prefs"
        const val KEY_HARDWARE_ID = "bound_hardware_id"
        private val CHILD_LINK_URI: Uri = Uri.parse("content://com.childapp.linkprovider/status")
    }

    override fun getName(): String = "SafeBrowserLinkModule"

    @ReactMethod
    fun getChildAppLinkStatus(promise: Promise) {
        val map = Arguments.createMap()
        try {
            val isChildInstalled = try {
                reactContext.packageManager.getPackageInfo("com.childapp", 0)
                true
            } catch (_: Exception) {
                false
            }
            map.putBoolean("childInstalled", isChildInstalled)

            if (!isChildInstalled) {
                map.putBoolean("isBound", false)
                map.putString("hardwareId", "")
                map.putString("childDeviceId", "")
                promise.resolve(map)
                return
            }

            val cursor = reactContext.contentResolver.query(CHILD_LINK_URI, null, null, null, null)
            cursor?.use {
                if (it.moveToFirst()) {
                    val boundInt = it.getInt(it.getColumnIndexOrThrow("isBound"))
                    val hwId = it.getString(it.getColumnIndexOrThrow("hardwareId")) ?: ""
                    val devId = it.getString(it.getColumnIndexOrThrow("childDeviceId")) ?: ""
                    map.putBoolean("isBound", boundInt == 1 && hwId.isNotBlank())
                    map.putString("hardwareId", hwId)
                    map.putString("childDeviceId", devId)
                    promise.resolve(map)
                    return
                }
            }

            map.putBoolean("isBound", false)
            map.putString("hardwareId", "")
            map.putString("childDeviceId", "")
            promise.resolve(map)
        } catch (_: Exception) {
            map.putBoolean("childInstalled", false)
            map.putBoolean("isBound", false)
            map.putString("hardwareId", "")
            map.putString("childDeviceId", "")
            promise.resolve(map)
        }
    }

    @ReactMethod
    fun saveLocalLink(hardwareId: String, promise: Promise) {
        try {
            reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_HARDWARE_ID, hardwareId)
                .apply()
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun clearLocalLink(promise: Promise) {
        try {
            reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_HARDWARE_ID)
                .apply()
            try {
                val dpm = reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
                val admin = SafeBrowserDeviceAdminReceiver.getComponentName(reactContext)
                if (dpm.isAdminActive(admin)) {
                    dpm.removeActiveAdmin(admin)
                }
            } catch (_: Exception) {}
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }
}
