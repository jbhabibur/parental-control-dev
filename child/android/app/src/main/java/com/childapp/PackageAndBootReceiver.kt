package com.childapp

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Handles:
 * 1) ACTION_BOOT_COMPLETED / ACTION_MY_PACKAGE_REPLACED:
 *    Reapplies DevicePolicyManager uninstall restrictions immediately after device restart.
 * 2) ACTION_PACKAGE_ADDED:
 *    Automatically applies uninstall restriction to newly installed apps when protection is enabled.
 * 3) ACTION_PACKAGE_REMOVED / ACTION_PACKAGE_FULLY_REMOVED:
 *    Verifies via Android PackageManager that the package was genuinely uninstalled (not just updated),
 *    clears the temporary approval window, and notifies the backend so the request is marked COMPLETED.
 */
class PackageAndBootReceiver : BroadcastReceiver() {

    companion object {
        private val ioExecutor = Executors.newSingleThreadExecutor()
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        PolicyStore.ensureInitialized(context)

        when (action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            Intent.ACTION_USER_UNLOCKED,
            Intent.ACTION_REBOOT,
            "android.intent.action.QUICKBOOT_POWERON",
            "com.htc.intent.action.QUICKBOOT_POWERON",
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                MonitorForegroundService.startIfNeeded(context)
                ioExecutor.execute {
                    PolicyStore.enforceUninstallProtection(context)
                }
            }

            Intent.ACTION_PACKAGE_ADDED -> {
                val isReplacing = intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)
                val addedPkg = intent.data?.schemeSpecificPart ?: return
                if (!isReplacing && addedPkg.isNotBlank()) {
                    ioExecutor.execute {
                        AppBlockerAccessibilityService.instance?.onApprovedPackageInstalled(addedPkg)
                        PolicyStore.markNewlyInstalledPackageBlocked(context, addedPkg)
                        PolicyStore.enforceUninstallProtectionForSinglePackage(context, addedPkg)
                        MonitorForegroundService.triggerAppsSyncNow(context)
                    }
                }
            }

            Intent.ACTION_PACKAGE_REMOVED,
            Intent.ACTION_PACKAGE_FULLY_REMOVED -> {
                val isReplacing = intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)
                if (isReplacing) return // Ignore package updates; only act on real uninstalls

                val removedPkg = intent.data?.schemeSpecificPart ?: return
                if (removedPkg.isBlank()) return

                ioExecutor.execute {
                    // Verify actual package removal via Android PackageManager
                    val stillInstalled = try {
                        context.packageManager.getPackageInfo(removedPkg, 0)
                        true
                    } catch (_: PackageManager.NameNotFoundException) {
                        false
                    } catch (_: Exception) {
                        false
                    }

                    if (!stillInstalled) {
                        PolicyStore.onPackageVerifiedUninstalled(context, removedPkg)
                        notifyBackendUninstallCompleted(context, removedPkg)
                    } else {
                        // Package is still installed -> ensure protection is restored if needed
                        PolicyStore.enforceUninstallProtectionForSinglePackage(context, removedPkg)
                    }
                }
            }
        }
    }

    private fun notifyBackendUninstallCompleted(context: Context, packageName: String) {
        try {
            val baseUrl = PolicyStore.getServerBaseUrl(context)
            val rawAndroidId = try {
                Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            } catch (_: Exception) {
                ""
            }
            val hwId = PolicyStore.hardwareId.ifBlank { rawAndroidId }
            val devId = PolicyStore.childDeviceId

            val payload = JSONObject().apply {
                if (devId.isNotBlank()) put("childDeviceId", devId)
                if (hwId.isNotBlank()) put("hardwareId", hwId)
                put("packageName", packageName)
                put("verifiedRemoved", true)
            }

            val url = URL("$baseUrl/device/uninstall-complete")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("Accept", "application/json")
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            conn.responseCode
            conn.disconnect()
        } catch (_: Exception) {
        }
    }
}
