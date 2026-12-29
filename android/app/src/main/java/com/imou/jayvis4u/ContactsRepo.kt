package com.imou.jayvis4u

import android.content.Context
import android.provider.ContactsContract
import com.imou.jayvis4u.core.ContactEntry

/** Reads the phone book (only called when READ_CONTACTS is granted). */
object ContactsRepo {
    fun readAll(ctx: Context): List<ContactEntry> {
        val byId = LinkedHashMap<String, ContactEntry>()
        try {
            ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(ContactsContract.CommonDataKinds.Phone.CONTACT_ID, ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
                null, null, null
            )?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    val num = c.getString(2) ?: ""
                    val old = byId[id]
                    if (old == null || old.phone.isBlank()) byId[id] = ContactEntry(name, num, old?.email ?: "")
                }
            }
        } catch (e: Exception) { /* permission revoked mid-read */ }
        try {
            ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Email.CONTENT_URI,
                arrayOf(ContactsContract.CommonDataKinds.Email.CONTACT_ID, ContactsContract.CommonDataKinds.Email.DISPLAY_NAME, ContactsContract.CommonDataKinds.Email.ADDRESS),
                null, null, null
            )?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    val mail = c.getString(2) ?: ""
                    val old = byId[id]
                    if (old == null) byId[id] = ContactEntry(name, "", mail)
                    else if (old.email.isBlank()) byId[id] = old.copy(email = mail)
                }
            }
        } catch (e: Exception) { }
        return byId.values.toList()
    }
}
