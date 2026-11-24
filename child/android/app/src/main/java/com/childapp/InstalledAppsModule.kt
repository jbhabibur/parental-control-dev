package com.childapp // Defines the app's package namespace

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class InstalledAppsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "InstalledAppsModule"

    @ReactMethod
    fun getInstalledApps(promise: Promise) {
        try {
            val pm: PackageManager = reactApplicationContext.packageManager
            val packages = pm.getInstalledApplications(PackageManager.GET_META_DATA)
            val appList = Arguments.createArray()

            for (appInfo in packages) {
                // Filter out pure system background services; keep user-installed & launchable apps
                val isSystemApp = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
                val launchIntent = pm.getLaunchIntentForPackage(appInfo.packageName)

                // Include all user-downloaded apps + launchable system apps (like YouTube, Chrome)
                if (!isSystemApp || launchIntent != null) {
                    val appMap = Arguments.createMap()
                    val appName = pm.getApplicationLabel(appInfo).toString()

                    appMap.putString("packageName", appInfo.packageName)
                    appMap.putString("appName", appName)
                    appMap.putBoolean("isSystemApp", isSystemApp)

                    appList.pushMap(appMap)
                }
            }

            promise.resolve(appList)
        } catch (e: Exception) {
            promise.reject("FETCH_APPS_ERROR", e.message, e)
        }
    }
}