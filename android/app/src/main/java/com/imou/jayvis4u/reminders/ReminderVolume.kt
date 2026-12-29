package com.imou.jayvis4u.reminders

import android.content.Context
import android.media.AudioManager
import com.imou.jayvis4u.core.ReminderVolumeAccess
import com.imou.jayvis4u.core.ReminderVolumeController
import com.imou.jayvis4u.core.ReminderVolumeStorage

internal object ReminderVolume {
    private var controller: ReminderVolumeController? = null

    @Synchronized
    fun get(context: Context): ReminderVolumeController? {
        return try {
            controller ?: create(context.applicationContext ?: context)?.also { controller = it }
        } catch (_: Exception) {
            null
        }
    }

    private fun create(context: Context): ReminderVolumeController? {
        val am = context.getSystemService(AudioManager::class.java) ?: return null
        val prefs = context.getSharedPreferences("jayvis_reminder_volume", Context.MODE_PRIVATE)
        val access = object : ReminderVolumeAccess {
            override fun current(stream: Int) = am.getStreamVolume(stream)
            override fun maximum(stream: Int) = am.getStreamMaxVolume(stream)
            override fun set(stream: Int, volume: Int) = am.setStreamVolume(stream, volume, 0)
        }
        val storage = object : ReminderVolumeStorage {
            override fun load(): Map<Int, Int> {
                val result = linkedMapOf<Int, Int>()
                for (stream in listOf(AudioManager.STREAM_ALARM, AudioManager.STREAM_MUSIC)) {
                    val key = "stream_$stream"
                    if (prefs.contains(key)) result[stream] = prefs.getInt(key, 0)
                }
                return result
            }

            override fun save(volumes: Map<Int, Int>) {
                val editor = prefs.edit().clear()
                for ((stream, volume) in volumes) editor.putInt("stream_$stream", volume)
                editor.commit()
            }
        }
        return ReminderVolumeController(access, storage)
    }
}
