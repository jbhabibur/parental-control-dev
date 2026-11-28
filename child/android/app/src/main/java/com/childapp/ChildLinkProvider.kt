package com.childapp

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri

/**
 * Exposes read-only binding status (hardwareId, childDeviceId, isBound) strictly to
 * com.safebrowser so SafeBrowser auto-connects on the same physical device when Child App is bound.
 */
class ChildLinkProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? {
        val caller = callingPackage ?: return null
        if (caller != "com.safebrowser") {
            throw SecurityException("Unauthorized package: $caller")
        }

        val ctx = context ?: return null
        PolicyStore.ensureInitialized(ctx)

        val isBound = PolicyStore.childDeviceId.isNotBlank() && PolicyStore.hardwareId.isNotBlank()
        val cursor = MatrixCursor(arrayOf("isBound", "hardwareId", "childDeviceId"))
        cursor.addRow(
            arrayOf<Any?>(
                if (isBound) 1 else 0,
                PolicyStore.hardwareId,
                PolicyStore.childDeviceId
            )
        )
        return cursor
    }

    override fun getType(uri: Uri): String = "vnd.android.cursor.item/vnd.com.childapp.linkstatus"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
