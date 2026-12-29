package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReminderVolumeControllerTest {
    private val alarm = 4
    private val music = 3

    private class FakeAudio : ReminderVolumeAccess {
        val volumes = mutableMapOf(4 to 2, 3 to 5)
        val writes = mutableListOf<Pair<Int, Int>>()
        var failRead = false
        var denyIncrease = false
        var denyRestore = false

        override fun current(stream: Int): Int {
            if (failRead) throw SecurityException("denied")
            return volumes.getValue(stream)
        }
        override fun maximum(stream: Int) = if (stream == 4) 7 else 15
        override fun set(stream: Int, volume: Int) {
            if (denyIncrease && volume == maximum(stream)) throw SecurityException("Do Not Disturb")
            if (denyRestore && volume != maximum(stream)) throw SecurityException("Do Not Disturb")
            volumes[stream] = volume
            writes.add(stream to volume)
        }
    }

    private class MemoryStorage : ReminderVolumeStorage {
        var values: Map<Int, Int> = emptyMap()
        override fun load() = values
        override fun save(volumes: Map<Int, Int>) { values = volumes.toMap() }
    }

    @Test fun alarmIsMaximizedAndOriginalVolumeRestored() {
        val a = FakeAudio()
        val c = ReminderVolumeController(a)
        val owner = Any()
        c.boost(owner, alarm)
        assertEquals(7, a.volumes[alarm])
        assertEquals(5, a.volumes[music])
        c.release(owner)
        assertEquals(2, a.volumes[alarm])
        c.release(owner)
        assertEquals(listOf(4 to 7, 4 to 2), a.writes)
    }

    @Test fun mediaStreamIsMaximizedAndRestoredIncludingMute() {
        val a = FakeAudio()
        a.volumes[music] = 0
        val c = ReminderVolumeController(a)
        val owner = Any()
        c.boost(owner, music)
        assertEquals(15, a.volumes[music])
        assertEquals(2, a.volumes[alarm])
        c.release(owner)
        assertEquals(0, a.volumes[music])
    }

    @Test fun queuedRemindersKeepOriginalVolumeAndSwitchStreams() {
        val a = FakeAudio()
        val c = ReminderVolumeController(a)
        val owner = Any()
        c.boost(owner, alarm)
        c.boost(owner, alarm)
        assertEquals(1, a.writes.size)
        c.boost(owner, music)
        assertEquals(2, a.volumes[alarm])
        assertEquals(15, a.volumes[music])
        c.release(owner)
        assertEquals(5, a.volumes[music])
    }

    @Test fun deniedVolumeChangesDoNotThrowAndCanBeRestoredLater() {
        val a = FakeAudio()
        val storage = MemoryStorage()
        val c = ReminderVolumeController(a, storage)
        val owner = Any()
        a.denyIncrease = true
        c.boost(owner, alarm)
        assertEquals(2, a.volumes[alarm])
        c.release(owner)
        assertTrue(storage.values.isEmpty())

        a.denyIncrease = false
        c.boost(owner, alarm)
        a.denyRestore = true
        a.volumes[music] = 5
        c.release(owner)
        assertEquals(mapOf(4 to 2), storage.values)
        a.denyRestore = false
        c.recover()
        assertEquals(2, a.volumes[alarm])
        assertTrue(storage.values.isEmpty())

        a.failRead = true
        c.boost(owner, alarm)
        c.release(owner)
        assertEquals(2, a.volumes[alarm])
    }

    @Test fun recoversSavedVolumeAfterUnexpectedProcessExit() {
        val a = FakeAudio()
        val storage = MemoryStorage()
        ReminderVolumeController(a, storage).boost(Any(), alarm)
        assertEquals(7, a.volumes[alarm])
        val restarted = ReminderVolumeController(a, storage)
        val owner = Any()
        restarted.boost(owner, alarm)
        restarted.release(owner)
        assertEquals(2, a.volumes[alarm])

        ReminderVolumeController(a, storage).boost(Any(), music)
        ReminderVolumeController(a, storage).recover()
        assertEquals(5, a.volumes[music])
    }

    @Test fun destroyingPreviousServiceDoesNotRestoreNewServicesVolume() {
        val a = FakeAudio()
        val c = ReminderVolumeController(a)
        val first = Any()
        val second = Any()
        c.boost(first, alarm)
        c.release(first)
        c.boost(second, alarm)
        c.release(first)
        c.recover()
        assertEquals(7, a.volumes[alarm])
        c.release(second)
        assertEquals(2, a.volumes[alarm])
    }
}
