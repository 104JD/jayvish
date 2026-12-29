package com.imou.jayvis4u.core

interface ReminderVolumeAccess {
    fun current(stream: Int): Int
    fun maximum(stream: Int): Int
    fun set(stream: Int, volume: Int)
}

interface ReminderVolumeStorage {
    fun load(): Map<Int, Int>
    fun save(volumes: Map<Int, Int>)
}

/** Temporarily raises only the stream used by spoken reminders. Never changes Do Not Disturb. */
class ReminderVolumeController(
    private val audio: ReminderVolumeAccess,
    private val storage: ReminderVolumeStorage? = null
) {
    private val saved = linkedMapOf<Int, Int>()
    private var owner: Any? = null

    init {
        try {
            storage?.load()?.let { saved.putAll(it) }
        } catch (_: Exception) { }
    }

    @Synchronized
    fun boost(requester: Any, stream: Int) {
        try {
            if (owner !== requester) {
                restoreSaved()
            } else {
                for (other in saved.keys.toList()) {
                    if (other != stream) restore(other)
                }
            }
            owner = requester
            val max = audio.maximum(stream)
            val current = audio.current(stream)
            if (!saved.containsKey(stream)) {
                saved[stream] = current
                persist()
            }
            if (current != max) audio.set(stream, max)
        } catch (_: SecurityException) {
            // Do Not Disturb or device policy may deny volume changes; speech must continue.
        } catch (_: Exception) { }
    }

    @Synchronized
    fun release(requester: Any) {
        try {
            if (owner === requester || owner == null) {
                owner = null
                restoreSaved()
            }
        } catch (_: Exception) { }
    }

    /** Restores volumes left behind if the previous process ended unexpectedly. */
    @Synchronized
    fun recover() {
        try {
            if (owner == null) restoreSaved()
        } catch (_: Exception) { }
    }

    private fun restoreSaved() {
        for (stream in saved.keys.toList()) restore(stream)
    }

    private fun restore(stream: Int) {
        val original = saved[stream] ?: return
        try {
            if (audio.current(stream) != original) audio.set(stream, original)
            saved.remove(stream)
            persist()
        } catch (_: SecurityException) {
            // Keep the original value so a later attempt can restore it.
        } catch (_: Exception) {
            // Keep the original value so a later attempt can restore it.
        }
    }

    private fun persist() {
        try {
            storage?.save(saved.toMap())
        } catch (_: Exception) { }
    }
}
