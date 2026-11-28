package com.safebrowser

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri

/**
 * Exposes read-only SafeBrowser binding status strictly to com.childapp so if SafeBrowser
 * was paired first with a binding code, Child App installed later links to the same ChildDevice.
 */
class SafeBrowserLinkProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? {
        val caller = callingPackage ?: return null
        if (caller != "com.childapp") {
            throw SecurityException("Unauthorized package: $caller")
        }

        val ctx = context ?: return null
        val prefs = ctx.getSharedPreferences(SafeBrowserLinkModule.PREFS_NAME, Context.MODE_PRIVATE)
        val hwId = prefs.getString(SafeBrowserLinkModule.KEY_HARDWARE_ID, "") ?: ""
        val isBound = hwId.isNotBlank()

        val cursor = MatrixCursor(arrayOf("isBound", "hardwareId"))
        cursor.addRow(arrayOf<Any?>(if (isBound) 1 else 0, hwId))
        return cursor
    }

    override fun getType(uri: Uri): String = "vnd.android.cursor.item/vnd.com.safebrowser.linkstatus"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
