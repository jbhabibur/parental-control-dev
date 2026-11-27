package com.childapp

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Process
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.Calendar
import java.util.concurrent.ConcurrentHashMap

/**
 * Shared native collector for UsageStats sessions and installed apps,
 * used by both InstalledAppsModule (RN bridge) and MonitorForegroundService (headless BG sync).
 */
object UsageSessionCollector {

    private val iconBase64Cache = ConcurrentHashMap<String, String>()

    private fun drawableToBase64(drawable: Drawable): String {
        val targetSize = 64
        val bitmap: Bitmap = if (drawable is BitmapDrawable && drawable.bitmap != null) {
            Bitmap.createScaledBitmap(drawable.bitmap, targetSize, targetSize, true)
        } else {
            val bmp = Bitmap.createBitmap(targetSize, targetSize, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            drawable.setBounds(0, 0, canvas.width, canvas.height)
            drawable.draw(canvas)
            bmp
        }
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 70, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    fun hasUsageStatsPermission(context: Context): Boolean {
        return try {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    fun collectTodayUsageSessionsJson(context: Context): JSONArray {
        val sessionsArray = JSONArray()
        if (!hasUsageStatsPermission(context)) return sessionsArray

        try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val cal = Calendar.getInstance()
            val endTime = cal.timeInMillis
            cal.set(Calendar.HOUR_OF_DAY, 0)
            cal.set(Calendar.MINUTE, 0)
            cal.set(Calendar.SECOND, 0)
            cal.set(Calendar.MILLISECOND, 0)
            val startTime = cal.timeInMillis

            val events = usm.queryEvents(startTime, endTime)
            val event = UsageEvents.Event()
            val activeStartMap = mutableMapOf<String, Long>()
            val usageMinutesByPkg = mutableMapOf<String, Int>()

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    activeStartMap[pkg] = event.timeStamp
                } else if (
                    event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                    event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
                ) {
                    val started = activeStartMap.remove(pkg)
                    if (started != null && event.timeStamp > started) {
                        val durMs = event.timeStamp - started
                        if (durMs >= 15_000L) {
                            val mins = Math.max(1, Math.round(durMs / 60_000f))
                            usageMinutesByPkg[pkg] = (usageMinutesByPkg[pkg] ?: 0) + mins

                            val obj = JSONObject().apply {
                                put("packageName", pkg)
                                put("startTime", started.toDouble())
                                put("endTime", event.timeStamp.toDouble())
                                put("durationMinutes", mins)
                            }
                            sessionsArray.put(obj)
                        }
                    }
                }
            }

            val usageJson = JSONObject()
            for ((pkg, mins) in usageMinutesByPkg) {
                usageJson.put(pkg, mins)
            }
            PolicyStore.updateTodayUsageJson(context, usageJson.toString())
        } catch (_: Exception) {
        }
        return sessionsArray
    }

    fun collectInstalledAppsPayload(context: Context): JSONArray {
        val result = JSONArray()
        try {
            val pm = context.packageManager
            val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val launchableSet = pm.queryIntentActivities(launchIntent, 0)
                .mapNotNull { it.activityInfo?.packageName }
                .toSet()

            val installed = pm.getInstalledApplications(PackageManager.GET_META_DATA)
            for (appInfo in installed) {
                val pkg = appInfo.packageName ?: continue
                if (pkg == context.packageName) continue

                val isRawSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                    (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                val isLaunchable = launchableSet.contains(pkg)
                if (isRawSystem && !isLaunchable) continue

                val label = try {
                    pm.getApplicationLabel(appInfo).toString()
                } catch (_: Exception) {
                    pkg
                }
                val isCrashSafe = CrashSafeAppFilter.isCrashSafeApp(context, pkg)

                val cachedIcon = iconBase64Cache[pkg] ?: try {
                    val encoded = drawableToBase64(pm.getApplicationIcon(appInfo))
                    iconBase64Cache[pkg] = encoded
                    encoded
                } catch (_: Exception) {
                    null
                }

                val item = JSONObject().apply {
                    put("packageName", pkg)
                    put("appName", label)
                    put("isSystemApp", isRawSystem || isCrashSafe)
                    if (cachedIcon != null) {
                        put("iconBase64", cachedIcon)
                    }
                }
                result.put(item)
            }
        } catch (_: Exception) {
        }
        return result
    }

    private val galleryThumbCache = ConcurrentHashMap<String, String>()

    fun hasGalleryPermission(context: Context): Boolean {
        val perm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            android.Manifest.permission.READ_MEDIA_IMAGES
        } else {
            android.Manifest.permission.READ_EXTERNAL_STORAGE
        }
        return context.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED
    }

    fun collectRecentGalleryThumbnails(context: Context, limit: Int = 30): JSONArray {
        val photosArray = JSONArray()
        if (!hasGalleryPermission(context)) return photosArray

        try {
            val cr = context.contentResolver
            val uri = android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            val projection = arrayOf(
                android.provider.MediaStore.Images.Media._ID,
                android.provider.MediaStore.Images.Media.DISPLAY_NAME,
                android.provider.MediaStore.Images.Media.DATE_TAKEN,
                android.provider.MediaStore.Images.Media.DATE_ADDED,
                android.provider.MediaStore.Images.Media.WIDTH,
                android.provider.MediaStore.Images.Media.HEIGHT
            )
            val sortOrder = "${android.provider.MediaStore.Images.Media.DATE_ADDED} DESC"
            cr.query(uri, projection, null, null, sortOrder)?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media._ID)
                val nameCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DISPLAY_NAME)
                val takenCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DATE_TAKEN)
                val addedCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DATE_ADDED)
                val widthCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.WIDTH)
                val heightCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.HEIGHT)

                var count = 0
                while (cursor.moveToNext() && count < limit) {
                    val id = cursor.getLong(idCol)
                    val idStr = id.toString()
                    val name = cursor.getString(nameCol) ?: "photo_$idStr.jpg"
                    val dateTakenMs = cursor.getLong(takenCol).let {
                        if (it > 0) it else cursor.getLong(addedCol) * 1000L
                    }
                    val w = cursor.getInt(widthCol)
                    val h = cursor.getInt(heightCol)

                    val b64 = galleryThumbCache[idStr] ?: try {
                        val contentUri = android.content.ContentUris.withAppendedId(uri, id)
                        val bmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            cr.loadThumbnail(contentUri, android.util.Size(200, 200), null)
                        } else {
                            @Suppress("DEPRECATION")
                            android.provider.MediaStore.Images.Thumbnails.getThumbnail(
                                cr,
                                id,
                                android.provider.MediaStore.Images.Thumbnails.MINI_KIND,
                                null
                            )
                        }
                        if (bmp != null) {
                            val out = ByteArrayOutputStream()
                            bmp.compress(Bitmap.CompressFormat.JPEG, 60, out)
                            val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                            galleryThumbCache[idStr] = encoded
                            encoded
                        } else null
                    } catch (_: Exception) {
                        null
                    }

                    if (!b64.isNullOrBlank()) {
                        val obj = JSONObject().apply {
                            put("id", idStr)
                            put("filename", name)
                            put("takenAt", dateTakenMs)
                            put("width", w)
                            put("height", h)
                            put("thumbnailBase64", b64)
                        }
                        photosArray.put(obj)
                        count++
                    }
                }
            }
        } catch (_: Exception) {
        }
        return photosArray
    }
}
