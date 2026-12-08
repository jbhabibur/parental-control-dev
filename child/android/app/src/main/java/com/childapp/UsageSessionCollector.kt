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
            PolicyStore.ensureTodayUsageFresh(context)
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val dhakaTz = java.util.TimeZone.getTimeZone("Asia/Dhaka")
            val cal = Calendar.getInstance(dhakaTz)
            val endTime = cal.timeInMillis
            cal.set(Calendar.HOUR_OF_DAY, 0)
            cal.set(Calendar.MINUTE, 0)
            cal.set(Calendar.SECOND, 0)
            cal.set(Calendar.MILLISECOND, 0)
            val startTime = cal.timeInMillis

            val events = usm.queryEvents(startTime, endTime)
            val event = UsageEvents.Event()
            var currentActivePkg: String? = null
            var currentActiveStartMs = 0L
            val usageSecondsByPkg = mutableMapOf<String, Int>()
            val maxElapsedSecs = ((endTime - startTime) / 1000L).toInt().coerceIn(0, 86400)
            var totalRecordedSecs = 0

            fun recordSession(pkg: String, rawStart: Long, rawEnd: Long) {
                if (pkg == "com.android.systemui" || pkg == "android") return
                val started = maxOf(rawStart, startTime)
                val ended = minOf(rawEnd, endTime)
                if (ended <= started) return
                val durMs = ended - started
                if (durMs >= 1_000L && totalRecordedSecs < maxElapsedSecs) {
                    val remaining = maxElapsedSecs - totalRecordedSecs
                    val secs = minOf(remaining, (durMs / 1000L).toInt())
                    if (secs <= 0) return
                    totalRecordedSecs += secs
                    val mins = secs / 60
                    usageSecondsByPkg[pkg] = (usageSecondsByPkg[pkg] ?: 0) + secs

                    val obj = JSONObject().apply {
                        put("packageName", pkg)
                        put("startTime", started.toDouble())
                        put("endTime", ended.toDouble())
                        put("durationMinutes", mins)
                        put("durationSeconds", secs)
                    }
                    sessionsArray.put(obj)
                }
            }

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (pkg == "com.android.systemui" || pkg == "android") continue
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    if (currentActivePkg != null && currentActivePkg != pkg) {
                        recordSession(currentActivePkg!!, currentActiveStartMs, event.timeStamp)
                        currentActivePkg = pkg
                        currentActiveStartMs = event.timeStamp
                    } else if (currentActivePkg == null) {
                        currentActivePkg = pkg
                        currentActiveStartMs = event.timeStamp
                    }
                } else if (
                    event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                    event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
                ) {
                    if (currentActivePkg == pkg) {
                        recordSession(pkg, currentActiveStartMs, event.timeStamp)
                        currentActivePkg = null
                        currentActiveStartMs = 0L
                    }
                }
            }

            // Include currently active foreground app session up to right now (real-time 1s accuracy)
            if (currentActivePkg != null && currentActiveStartMs > 0L) {
                recordSession(currentActivePkg!!, currentActiveStartMs, endTime)
            }

            val usageMinsJson = JSONObject()
            val usageSecsJson = JSONObject()
            for ((pkg, secs) in usageSecondsByPkg) {
                usageSecsJson.put(pkg, secs)
                usageMinsJson.put(pkg, secs / 60)
            }
            PolicyStore.updateTodayUsageJson(context, usageMinsJson.toString())
            PolicyStore.updateTodayUsageSecondsJson(context, usageSecsJson.toString())
        } catch (_: Exception) {
        }
        return sessionsArray
    }

    /**
     * Returns (packageName, appName) of the currently active foreground app,
     * ignoring SystemUI and launchers when a real app is active.
     */
    fun getCurrentForegroundApp(context: Context): Pair<String, String>? {
        if (!hasUsageStatsPermission(context)) return null
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val endTime = System.currentTimeMillis()
            val startTime = endTime - 15 * 60 * 1000L // last 15 minutes
            val events = usm.queryEvents(startTime, endTime)
            val event = UsageEvents.Event()
            var latestResumedPkg: String? = null
            var latestResumedTs = 0L

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (pkg == "com.android.systemui" || pkg == "android") continue
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    if (event.timeStamp >= latestResumedTs) {
                        latestResumedTs = event.timeStamp
                        latestResumedPkg = pkg
                    }
                } else if (
                    (event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                     event.eventType == UsageEvents.Event.ACTIVITY_STOPPED) &&
                    pkg == latestResumedPkg &&
                    event.timeStamp > latestResumedTs
                ) {
                    latestResumedPkg = null
                }
            }

            val finalPkg = latestResumedPkg ?: return null
            val pm = context.packageManager
            val appName = try {
                val ai = pm.getApplicationInfo(finalPkg, 0)
                pm.getApplicationLabel(ai)?.toString()?.takeIf { it.isNotBlank() } ?: finalPkg
            } catch (_: Exception) {
                finalPkg
            }
            Pair(finalPkg, appName)
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Collects up to [days] (default 30) days of historical usage sessions.
     * Uses granular UsageEvents for recent days (~10 days) and falls back to
     * UsageStatsManager.INTERVAL_DAILY for older days up to 30 days.
     */
    fun collectHistoricalUsageSessionsJson(context: Context, days: Int = 30): JSONArray {
        val sessionsArray = JSONArray()
        if (!hasUsageStatsPermission(context)) return sessionsArray

        try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val dhakaTz = java.util.TimeZone.getTimeZone("Asia/Dhaka")
            val nowCal = Calendar.getInstance(dhakaTz)
            val endTime = nowCal.timeInMillis

            val dayFmt = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).apply {
                timeZone = dhakaTz
            }
            val todayDateKey = dayFmt.format(java.util.Date(endTime))
            val coveredPkgDays = HashSet<String>()

            // 1. Granular events for recent days (excluding today, which is synced live by collectTodayUsageSessionsJson)
            val eventDays = minOf(days, 10)
            val eventsStartCal = Calendar.getInstance(dhakaTz).apply {
                add(Calendar.DAY_OF_YEAR, -(eventDays - 1))
                set(Calendar.HOUR_OF_DAY, 0)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            val events = usm.queryEvents(eventsStartCal.timeInMillis, endTime)
            val event = UsageEvents.Event()
            val activeStartMap = mutableMapOf<String, Long>()

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    if (!activeStartMap.containsKey(pkg)) {
                        activeStartMap[pkg] = event.timeStamp
                    }
                } else if (
                    event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                    event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
                ) {
                    val started = activeStartMap.remove(pkg)
                    if (started != null && event.timeStamp > started) {
                        val durMs = event.timeStamp - started
                        val dateKey = dayFmt.format(java.util.Date(started))
                        if (dateKey != todayDateKey && durMs >= 1_000L) {
                            val secs = maxOf(1, Math.round(durMs / 1000f))
                            val mins = maxOf(1, Math.round(durMs / 60_000f))
                            coveredPkgDays.add("$pkg|$dateKey")

                            val obj = JSONObject().apply {
                                put("packageName", pkg)
                                put("startTime", started.toDouble())
                                put("endTime", event.timeStamp.toDouble())
                                put("durationMinutes", mins)
                                put("durationSeconds", secs)
                            }
                            sessionsArray.put(obj)
                        }
                    }
                }
            }

            // 2. Daily aggregated stats fallback for older days up to 30 days
            val statsStartCal = Calendar.getInstance().apply {
                add(Calendar.DAY_OF_YEAR, -(days - 1))
                set(Calendar.HOUR_OF_DAY, 0)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            val dailyStats = usm.queryUsageStats(
                UsageStatsManager.INTERVAL_DAILY,
                statsStartCal.timeInMillis,
                endTime
            ) ?: emptyList()

            val aggregatedByPkgDay = mutableMapOf<String, Pair<Long, Long>>()
            for (stat in dailyStats) {
                val pkg = stat.packageName ?: continue
                val fgMs = stat.totalTimeInForeground
                if (fgMs < 60_000L) continue
                val stamp = if (stat.lastTimeUsed > 0L) stat.lastTimeUsed else stat.firstTimeStamp
                if (stamp < statsStartCal.timeInMillis) continue
                val dateKey = dayFmt.format(java.util.Date(stamp))
                val key = "$pkg|$dateKey"
                if (coveredPkgDays.contains(key)) continue

                val prev = aggregatedByPkgDay[key]
                val nextMs = (prev?.first ?: 0L) + fgMs
                aggregatedByPkgDay[key] = Pair(nextMs, stamp)
            }

            for ((key, pair) in aggregatedByPkgDay) {
                val parts = key.split("|", limit = 2)
                if (parts.size != 2) continue
                val pkg = parts[0]
                val dateKey = parts[1]
                val totalMs = pair.first
                val mins = maxOf(1, Math.round(totalMs / 60_000f))

                val parsedDay = try { dayFmt.parse(dateKey) } catch (_: Exception) { null } ?: continue
                val noonCal = Calendar.getInstance().apply {
                    time = parsedDay
                    set(Calendar.HOUR_OF_DAY, 12)
                    set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                val startMs = noonCal.timeInMillis
                val endMs = startMs + totalMs

                val obj = JSONObject().apply {
                    put("packageName", pkg)
                    put("startTime", startMs.toDouble())
                    put("endTime", endMs.toDouble())
                    put("durationMinutes", mins)
                }
                sessionsArray.put(obj)
            }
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
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.checkSelfPermission(android.Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED ||
                context.checkSelfPermission(android.Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
        } else {
            context.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun hasVideoPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.checkSelfPermission(android.Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED ||
                context.checkSelfPermission(android.Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
        } else {
            context.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun collectRecentGalleryThumbnails(context: Context, limit: Int = 36): JSONArray {
        val photosArray = JSONArray()
        if (!hasGalleryPermission(context)) return photosArray

        val rawItems = mutableListOf<JSONObject>()
        val cr = context.contentResolver

        // 1. Collect recent images
        try {
            val imgUri = android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            val projection = arrayOf(
                android.provider.MediaStore.Images.Media._ID,
                android.provider.MediaStore.Images.Media.DISPLAY_NAME,
                android.provider.MediaStore.Images.Media.MIME_TYPE,
                android.provider.MediaStore.Images.Media.DATE_TAKEN,
                android.provider.MediaStore.Images.Media.DATE_ADDED,
                android.provider.MediaStore.Images.Media.WIDTH,
                android.provider.MediaStore.Images.Media.HEIGHT,
                android.provider.MediaStore.Images.Media.SIZE
            )
            val sortOrder = "${android.provider.MediaStore.Images.Media.DATE_ADDED} DESC"
            cr.query(imgUri, projection, null, null, sortOrder)?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media._ID)
                val nameCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DISPLAY_NAME)
                val mimeCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.MIME_TYPE)
                val takenCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DATE_TAKEN)
                val addedCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.DATE_ADDED)
                val widthCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.WIDTH)
                val heightCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.HEIGHT)
                val sizeCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Images.Media.SIZE)

                var count = 0
                while (cursor.moveToNext() && count < limit) {
                    val id = cursor.getLong(idCol)
                    val idStr = id.toString()
                    val name = cursor.getString(nameCol) ?: "photo_$idStr.jpg"
                    val mime = cursor.getString(mimeCol) ?: "image/jpeg"
                    val dateTakenMs = cursor.getLong(takenCol).let {
                        if (it > 0) it else cursor.getLong(addedCol) * 1000L
                    }
                    val w = cursor.getInt(widthCol)
                    val h = cursor.getInt(heightCol)
                    val fileSize = cursor.getInt(sizeCol)

                    val b64 = galleryThumbCache[idStr] ?: try {
                        val contentUri = android.content.ContentUris.withAppendedId(imgUri, id)
                        val bmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            cr.loadThumbnail(contentUri, android.util.Size(480, 480), null)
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
                            bmp.compress(Bitmap.CompressFormat.JPEG, 84, out)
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
                            put("mediaType", "IMAGE")
                            put("mimeType", mime)
                            put("takenAt", dateTakenMs)
                            put("width", w)
                            put("height", h)
                            put("durationMs", 0)
                            put("fileSize", fileSize)
                            put("thumbnailBase64", b64)
                        }
                        rawItems.add(obj)
                        count++
                    }
                }
            }
        } catch (_: Exception) {
        }

        // 2. Collect recent videos
        if (hasVideoPermission(context)) {
            try {
                val vidUri = android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                val projection = arrayOf(
                    android.provider.MediaStore.Video.Media._ID,
                    android.provider.MediaStore.Video.Media.DISPLAY_NAME,
                    android.provider.MediaStore.Video.Media.MIME_TYPE,
                    android.provider.MediaStore.Video.Media.DATE_TAKEN,
                    android.provider.MediaStore.Video.Media.DATE_ADDED,
                    android.provider.MediaStore.Video.Media.WIDTH,
                    android.provider.MediaStore.Video.Media.HEIGHT,
                    android.provider.MediaStore.Video.Media.DURATION,
                    android.provider.MediaStore.Video.Media.SIZE
                )
                val sortOrder = "${android.provider.MediaStore.Video.Media.DATE_ADDED} DESC"
                cr.query(vidUri, projection, null, null, sortOrder)?.use { cursor ->
                    val idCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media._ID)
                    val nameCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.DISPLAY_NAME)
                    val mimeCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.MIME_TYPE)
                    val takenCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.DATE_TAKEN)
                    val addedCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.DATE_ADDED)
                    val widthCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.WIDTH)
                    val heightCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.HEIGHT)
                    val durCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.DURATION)
                    val sizeCol = cursor.getColumnIndexOrThrow(android.provider.MediaStore.Video.Media.SIZE)

                    var vCount = 0
                    while (cursor.moveToNext() && vCount < 15) {
                        val id = cursor.getLong(idCol)
                        val mediaId = "vid_$id"
                        val name = cursor.getString(nameCol) ?: "video_$id.mp4"
                        val mime = cursor.getString(mimeCol) ?: "video/mp4"
                        val dateTakenMs = cursor.getLong(takenCol).let {
                            if (it > 0) it else cursor.getLong(addedCol) * 1000L
                        }
                        val w = cursor.getInt(widthCol)
                        val h = cursor.getInt(heightCol)
                        val durMs = cursor.getLong(durCol).toInt().coerceAtLeast(0)
                        val fileSize = cursor.getInt(sizeCol)

                        val b64 = galleryThumbCache[mediaId] ?: try {
                            val contentUri = android.content.ContentUris.withAppendedId(vidUri, id)
                            val bmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                cr.loadThumbnail(contentUri, android.util.Size(480, 480), null)
                            } else {
                                @Suppress("DEPRECATION")
                                android.provider.MediaStore.Video.Thumbnails.getThumbnail(
                                    cr,
                                    id,
                                    android.provider.MediaStore.Video.Thumbnails.MINI_KIND,
                                    null
                                )
                            }
                            if (bmp != null) {
                                val out = ByteArrayOutputStream()
                                bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
                                val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                                galleryThumbCache[mediaId] = encoded
                                encoded
                            } else null
                        } catch (_: Exception) {
                            null
                        }

                        if (!b64.isNullOrBlank()) {
                            val obj = JSONObject().apply {
                                put("id", mediaId)
                                put("filename", name)
                                put("mediaType", "VIDEO")
                                put("mimeType", mime)
                                put("takenAt", dateTakenMs)
                                put("width", w)
                                put("height", h)
                                put("durationMs", durMs)
                                put("fileSize", fileSize)
                                put("thumbnailBase64", b64)
                            }
                            rawItems.add(obj)
                            vCount++
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }

        rawItems.sortByDescending { it.optLong("takenAt", 0L) }
        val finalSlice = rawItems.take(limit)
        for ((idx, item) in finalSlice.withIndex()) {
            if (idx < 6 && item.optString("mediaType") == "IMAGE") {
                collectHighResPhotoBase64(context, item.optString("id"))?.let { hd ->
                    item.put("highResBase64", hd)
                }
            }
            photosArray.put(item)
        }
        return photosArray
    }

    fun collectHighResPhotoBase64(context: Context, mediaId: String, maxDimension: Int = 2560): String? {
        if (!hasGalleryPermission(context)) return null
        val cr = context.contentResolver

        if (mediaId.startsWith("vid_")) {
            val vidId = mediaId.removePrefix("vid_").toLongOrNull() ?: return null
            return try {
                val contentUri = android.content.ContentUris.withAppendedId(
                    android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                    vidId
                )
                val maxVideoBytes = 12 * 1024 * 1024
                val out = ByteArrayOutputStream()
                var totalRead = 0
                var tooLarge = false
                cr.openInputStream(contentUri)?.use { input ->
                    val buf = ByteArray(64 * 1024)
                    var read: Int
                    while (input.read(buf).also { read = it } != -1) {
                        totalRead += read
                        if (totalRead > maxVideoBytes) {
                            tooLarge = true
                            break
                        }
                        out.write(buf, 0, read)
                    }
                }
                if (!tooLarge && totalRead > 0) {
                    Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                } else {
                    val bmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        cr.loadThumbnail(contentUri, android.util.Size(1280, 1280), null)
                    } else null
                    if (bmp != null) {
                        val frameOut = ByteArrayOutputStream()
                        bmp.compress(Bitmap.CompressFormat.JPEG, 92, frameOut)
                        Base64.encodeToString(frameOut.toByteArray(), Base64.NO_WRAP)
                    } else null
                }
            } catch (_: Exception) {
                null
            }
        }

        val id = mediaId.toLongOrNull() ?: return null
        return try {
            val contentUri = android.content.ContentUris.withAppendedId(
                android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                id
            )
            val rawOut = ByteArrayOutputStream()
            var rawSize = 0
            val maxRawImageBytes = 5 * 1024 * 1024
            var exceedsRawLimit = false
            cr.openInputStream(contentUri)?.use { input ->
                val buf = ByteArray(32 * 1024)
                var r: Int
                while (input.read(buf).also { r = it } != -1) {
                    rawSize += r
                    if (rawSize > maxRawImageBytes) {
                        exceedsRawLimit = true
                        break
                    }
                    rawOut.write(buf, 0, r)
                }
            }
            if (!exceedsRawLimit && rawSize > 0) {
                return Base64.encodeToString(rawOut.toByteArray(), Base64.NO_WRAP)
            }

            val boundsOpts = android.graphics.BitmapFactory.Options().apply {
                inJustDecodeBounds = true
            }
            cr.openInputStream(contentUri)?.use { input ->
                android.graphics.BitmapFactory.decodeStream(input, null, boundsOpts)
            }
            val origW = boundsOpts.outWidth
            val origH = boundsOpts.outHeight
            if (origW <= 0 || origH <= 0) return null

            var sampleSize = 1
            while (origW / sampleSize > maxDimension || origH / sampleSize > maxDimension) {
                sampleSize *= 2
            }

            val decodeOpts = android.graphics.BitmapFactory.Options().apply {
                inSampleSize = sampleSize
            }
            val decoded = cr.openInputStream(contentUri)?.use { input ->
                android.graphics.BitmapFactory.decodeStream(input, null, decodeOpts)
            } ?: return null

            val maxSide = maxOf(decoded.width, decoded.height)
            val scaled = if (maxSide > maxDimension) {
                val ratio = maxDimension.toFloat() / maxSide.toFloat()
                Bitmap.createScaledBitmap(
                    decoded,
                    (decoded.width * ratio).toInt().coerceAtLeast(1),
                    (decoded.height * ratio).toInt().coerceAtLeast(1),
                    true
                )
            } else {
                decoded
            }

            val out = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 94, out)
            if (scaled !== decoded) decoded.recycle()
            scaled.recycle()
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    fun deleteGalleryPhotosByIds(context: Context, mediaIds: List<String>): List<String> {
        val deleted = mutableListOf<String>()
        if (!hasGalleryPermission(context)) return deleted
        val cr = context.contentResolver
        for (rawId in mediaIds) {
            try {
                if (rawId.startsWith("vid_")) {
                    val vidId = rawId.removePrefix("vid_").toLongOrNull() ?: continue
                    val contentUri = android.content.ContentUris.withAppendedId(
                        android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                        vidId
                    )
                    val rows = cr.delete(contentUri, null, null)
                    if (rows > 0) {
                        galleryThumbCache.remove(rawId)
                        deleted.add(rawId)
                    }
                } else {
                    val id = rawId.toLongOrNull() ?: continue
                    val contentUri = android.content.ContentUris.withAppendedId(
                        android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        id
                    )
                    val rows = cr.delete(contentUri, null, null)
                    if (rows > 0) {
                        galleryThumbCache.remove(rawId)
                        deleted.add(rawId)
                    }
                }
            } catch (_: Exception) {
            }
        }
        return deleted
    }

    fun collectRecentCallLogs(context: Context, limit: Int = 50): JSONArray {
        val arr = JSONArray()
        val granted = context.checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) return arr

        try {
            val projection = arrayOf(
                android.provider.CallLog.Calls.NUMBER,
                android.provider.CallLog.Calls.CACHED_NAME,
                android.provider.CallLog.Calls.TYPE,
                android.provider.CallLog.Calls.DURATION,
                android.provider.CallLog.Calls.DATE
            )
            context.contentResolver.query(
                android.provider.CallLog.Calls.CONTENT_URI,
                projection,
                null,
                null,
                "${android.provider.CallLog.Calls.DATE} DESC"
            )?.use { cursor ->
                val numIdx = cursor.getColumnIndex(android.provider.CallLog.Calls.NUMBER)
                val nameIdx = cursor.getColumnIndex(android.provider.CallLog.Calls.CACHED_NAME)
                val typeIdx = cursor.getColumnIndex(android.provider.CallLog.Calls.TYPE)
                val durIdx = cursor.getColumnIndex(android.provider.CallLog.Calls.DURATION)
                val dateIdx = cursor.getColumnIndex(android.provider.CallLog.Calls.DATE)

                var count = 0
                while (cursor.moveToNext() && count < limit) {
                    val number = if (numIdx >= 0) cursor.getString(numIdx) ?: "" else ""
                    if (number.isBlank()) continue
                    val name = if (nameIdx >= 0) cursor.getString(nameIdx) else null
                    val typeInt = if (typeIdx >= 0) cursor.getInt(typeIdx) else android.provider.CallLog.Calls.INCOMING_TYPE
                    val callType = when (typeInt) {
                        android.provider.CallLog.Calls.OUTGOING_TYPE -> "OUTGOING"
                        android.provider.CallLog.Calls.MISSED_TYPE -> "MISSED"
                        android.provider.CallLog.Calls.REJECTED_TYPE -> "REJECTED"
                        else -> "INCOMING"
                    }
                    val duration = if (durIdx >= 0) cursor.getInt(durIdx) else 0
                    val dateMs = if (dateIdx >= 0) cursor.getLong(dateIdx) else 0L
                    if (dateMs <= 0L) continue

                    arr.put(JSONObject().apply {
                        put("phoneNumber", number)
                        if (!name.isNullOrBlank()) put("contactName", name)
                        put("callType", callType)
                        put("durationSeconds", duration)
                        put("calledAt", dateMs)
                    })
                    count++
                }
            }
        } catch (_: Exception) {
        }
        return arr
    }

    fun collectRecentSmsLogs(context: Context, limit: Int = 50): JSONArray {
        val arr = JSONArray()
        val granted = context.checkSelfPermission(android.Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) return arr

        try {
            val projection = arrayOf(
                android.provider.Telephony.Sms.ADDRESS,
                android.provider.Telephony.Sms.BODY,
                android.provider.Telephony.Sms.TYPE,
                android.provider.Telephony.Sms.DATE
            )
            context.contentResolver.query(
                android.provider.Telephony.Sms.CONTENT_URI,
                projection,
                null,
                null,
                "${android.provider.Telephony.Sms.DATE} DESC"
            )?.use { cursor ->
                val addrIdx = cursor.getColumnIndex(android.provider.Telephony.Sms.ADDRESS)
                val bodyIdx = cursor.getColumnIndex(android.provider.Telephony.Sms.BODY)
                val typeIdx = cursor.getColumnIndex(android.provider.Telephony.Sms.TYPE)
                val dateIdx = cursor.getColumnIndex(android.provider.Telephony.Sms.DATE)

                var count = 0
                while (cursor.moveToNext() && count < limit) {
                    val address = if (addrIdx >= 0) cursor.getString(addrIdx) ?: "" else ""
                    if (address.isBlank()) continue
                    val body = if (bodyIdx >= 0) cursor.getString(bodyIdx) ?: "" else ""
                    val typeInt = if (typeIdx >= 0) cursor.getInt(typeIdx) else android.provider.Telephony.Sms.MESSAGE_TYPE_INBOX
                    val smsType = if (typeInt == android.provider.Telephony.Sms.MESSAGE_TYPE_SENT) "SENT" else "INBOX"
                    val dateMs = if (dateIdx >= 0) cursor.getLong(dateIdx) else 0L
                    if (dateMs <= 0L) continue

                    arr.put(JSONObject().apply {
                        put("address", address)
                        put("body", body)
                        put("smsType", smsType)
                        put("receivedAt", dateMs)
                    })
                    count++
                }
            }
        } catch (_: Exception) {
        }
        return arr
    }
}
