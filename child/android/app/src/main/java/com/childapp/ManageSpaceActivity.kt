package com.childapp // Defines the app's package namespace

import android.app.Activity
import android.os.Bundle
import android.widget.Toast

class ManageSpaceActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Toast.makeText(
            this,
            "Storage management is locked by Parental Control.",
            Toast.LENGTH_LONG
        ).show()
        finish()
    }
}