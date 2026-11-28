package com.childapp

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor

/**
 * Local VPN sinkhole used as an OS-level Internet Kill-Switch when Parent turns
 * Child Internet OFF from Parent Dashboard. Routes all traffic into a dead TUN
 * interface without forwarding so all apps lose internet connectivity.
 */
class InternetBlockVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.childapp.VPN_START_BLOCK"
        const val ACTION_STOP = "com.childapp.VPN_STOP_BLOCK"

        @Volatile
        var isRunning: Boolean = false
            private set

        fun startBlocking(context: Context) {
            try {
                val prepareIntent = prepare(context.applicationContext)
                if (prepareIntent != null) {
                    // VPN consent not granted yet; cannot start VPN silently unless Device Owner Always-On VPN is set
                    return
                }
                val intent = Intent(context.applicationContext, InternetBlockVpnService::class.java).apply {
                    action = ACTION_START
                }
                context.applicationContext.startService(intent)
            } catch (_: Exception) {
            }
        }

        fun stopBlocking(context: Context) {
            try {
                val intent = Intent(context.applicationContext, InternetBlockVpnService::class.java).apply {
                    action = ACTION_STOP
                }
                context.applicationContext.startService(intent)
            } catch (_: Exception) {
            }
        }
    }

    private var vpnInterface: ParcelFileDescriptor? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopVpn()
            return START_NOT_STICKY
        }

        startSinkholeVpn()
        return START_STICKY
    }

    private fun startSinkholeVpn() {
        if (vpnInterface != null) return
        try {
            val builder = Builder()
                .setSession("ParentalControlInternetBlock")
                .addAddress("10.10.10.2", 32)
                .addRoute("0.0.0.0", 0)
                .addDnsServer("127.0.0.1")
                .setMtu(1500)

            // Keep ChildApp exempt so it can still receive "Internet ON" from Parent.
            try {
                builder.addDisallowedApplication(packageName)
            } catch (_: Exception) {
            }

            vpnInterface = builder.establish()
            isRunning = vpnInterface != null
        } catch (_: Exception) {
            isRunning = false
        }
    }

    private fun stopVpn() {
        isRunning = false
        try {
            vpnInterface?.close()
        } catch (_: Exception) {
        }
        vpnInterface = null
        try {
            stopSelf()
        } catch (_: Exception) {
        }
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }
}
