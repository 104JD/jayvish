package com.imou.jayvis4u.reminders

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import com.imou.jayvis4u.core.CustomReminder
import com.imou.jayvis4u.core.ReminderSchedulerLogic
import com.imou.jayvis4u.core.ReminderSource
import com.imou.jayvis4u.core.ResolvedReminder
import java.util.Locale
import java.util.UUID

class RemindersActivity : Activity() {

    companion object {
        private const val REQ_NOTIF = 301
        private const val REQ_CALENDAR = 302

        private val BG = Color.parseColor("#0F172A")
        private val CARD = Color.parseColor("#1E293B")
        private val CARD_BORDER = Color.parseColor("#334155")
        private val ACCENT = Color.parseColor("#38BDF8")
        private val TEXT_MAIN = Color.parseColor("#F8FAFC")
        private val TEXT_MUTED = Color.parseColor("#94A3B8")
        private val WARN_BG = Color.parseColor("#3B2F12")
        private val WARN_TEXT = Color.parseColor("#FDE68A")
        private val DANGER = Color.parseColor("#F87171")
        private val OK_TEXT = Color.parseColor("#4ADE80")
    }

    private lateinit var store: ReminderStore
    private val main = Handler(Looper.getMainLooper())
    private var contentLayout: LinearLayout? = null
    private var masterSwitch: Switch? = null
    private var statusText: TextView? = null
    private var updatingSwitch = false
    private var onboardingInProgress = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = ReminderStore(this)
        buildRootUi()
    }

    override fun onResume() {
        super.onResume()
        if (store.isEnabled()) {
            refreshInBackground(showToast = false)
        } else {
            renderList()
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun roundedBg(fill: Int, stroke: Int = Color.TRANSPARENT, radiusDp: Int = 14): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radiusDp).toFloat()
            if (stroke != Color.TRANSPARENT) setStroke(dp(1), stroke)
        }

    private fun buildRootUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
            setOnApplyWindowInsetsListener { v, ins ->
                @Suppress("DEPRECATION")
                v.setPadding(0, ins.systemWindowInsetTop, 0, ins.systemWindowInsetBottom)
                ins
            }
        }

        // Top bar
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(16), dp(10))
        }
        val backBtn = Button(this).apply {
            text = "← Back"
            isAllCaps = false
            setTextColor(ACCENT)
            background = roundedBg(CARD, CARD_BORDER, 10)
            setPadding(dp(12), dp(6), dp(12), dp(6))
            minHeight = 0
            minimumHeight = 0
            setOnClickListener { finish() }
        }
        val title = TextView(this).apply {
            text = "Spoken Reminders"
            textSize = 19f
            setTypeface(null, Typeface.BOLD)
            setTextColor(TEXT_MAIN)
            setPadding(dp(12), 0, 0, 0)
        }
        header.addView(backBtn)
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(header)

        val scroll = ScrollView(this).apply { isFillViewport = true }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(4), dp(16), dp(28))
        }
        contentLayout = body
        scroll.addView(body)
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        renderList()
    }

    private fun renderList() {
        val body = contentLayout ?: return
        body.removeAllViews()

        val enabled = store.isEnabled()

        // Master toggle card
        val masterCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(CARD, CARD_BORDER, 16)
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        val masterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val masterLabelCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        masterLabelCol.addView(TextView(this).apply {
            text = "Spoken reminders"
            textSize = 16f
            setTypeface(null, Typeface.BOLD)
            setTextColor(TEXT_MAIN)
        })
        val sub = TextView(this).apply {
            text = if (enabled) "On — Jayvis will speak each reminder out loud." else "Off — turn on to hear spoken reminders."
            textSize = 13f
            setTextColor(TEXT_MUTED)
            setPadding(0, dp(2), dp(8), 0)
        }
        statusText = sub
        masterLabelCol.addView(sub)

        val sw = Switch(this).apply {
            isChecked = enabled
            setOnCheckedChangeListener { _, checked ->
                if (updatingSwitch) return@setOnCheckedChangeListener
                if (checked) {
                    beginEnableFlow()
                } else {
                    store.setEnabled(false)
                    ReminderAlarmManager.cancelAll(applicationContext)
                    renderList()
                }
            }
        }
        masterSwitch = sw
        masterRow.addView(masterLabelCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        masterRow.addView(sw)
        masterCard.addView(masterRow)

        // Next reminder status
        if (enabled) {
            val next = ReminderSchedulerLogic.findNextReminder(
                nowMillis = System.currentTimeMillis(),
                calendarDays = store.getCachedDays(),
                customs = store.getCustomReminders(),
                disabledIds = store.getDisabledIds(),
                firedIds = store.getFiredIds()
            )
            val nextLine = if (next != null) {
                val today = ReminderSchedulerLogic.formatDateIst(System.currentTimeMillis())
                val dayWord = when (next.item.date) {
                    today -> "Today"
                    ReminderSchedulerLogic.addDaysIst(today, 1) -> "Tomorrow"
                    else -> next.item.date
                }
                "Next: $dayWord at ${ReminderSchedulerLogic.formatTime12Hour(next.item.time)} — ${next.item.text}"
            } else {
                "No upcoming reminders scheduled yet."
            }
            masterCard.addView(TextView(this).apply {
                text = nextLine
                textSize = 12.5f
                setTextColor(ACCENT)
                setPadding(0, dp(10), 0, 0)
            })
        }

        // Action buttons row
        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(12), 0, 0)
        }
        btnRow.addView(actionButton("Test voice") {
            ReminderSpeakService.startTestVoice(applicationContext)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })

        btnRow.addView(actionButton("Refresh") {
            refreshInBackground(showToast = true)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })

        btnRow.addView(actionButton("+ Add") {
            showAddCustomDialog()
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        masterCard.addView(btnRow)

        val lockTestBtn = actionButton("Test voice in 10s (lock screen)") {
            ReminderAlarmManager.scheduleLockScreenTest(applicationContext, 10_000L)
            Toast.makeText(
                this,
                "Scheduled! Lock your screen now — Jayvis will speak in 10 seconds.",
                Toast.LENGTH_LONG
            ).show()
        }
        lockTestBtn.background = roundedBg(Color.parseColor("#0284C7"), Color.TRANSPARENT, 10)
        masterCard.addView(
            lockTestBtn,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(8)
            }
        )

        body.addView(masterCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        // Wake-up reliability check card (Battery, Exact Alarms, Notifications, Calendar)
        addReliabilityCard(body)

                // Today & Tomorrow sections
        val now = System.currentTimeMillis()
        val today = ReminderSchedulerLogic.formatDateIst(now)
        val tomorrow = ReminderSchedulerLogic.addDaysIst(today, 1)
        val calDays = store.getCachedDays()
        val customs = store.getCustomReminders()
        val disabledIds = store.getDisabledIds()

        val todayItems = ReminderSchedulerLogic.buildDayReminders(today, calDays, customs, disabledIds)
        val tomorrowItems = ReminderSchedulerLogic.buildDayReminders(tomorrow, calDays, customs, disabledIds)

        addDaySection(body, "Today ($today)", todayItems)
        addDaySection(body, "Tomorrow ($tomorrow)", tomorrowItems)
        addCustomSection(body, customs)
    }

    private fun actionButton(label: String, onClick: () -> Unit): Button =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 13f
            setTextColor(TEXT_MAIN)
            background = roundedBg(Color.parseColor("#0EA5E9"), Color.TRANSPARENT, 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            minHeight = 0
            minimumHeight = 0
            setOnClickListener { onClick() }
        }

    private fun addDaySection(parent: LinearLayout, heading: String, items: List<ResolvedReminder>) {
        parent.addView(TextView(this).apply {
            text = heading
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(TEXT_MAIN)
            setPadding(dp(2), dp(6), 0, dp(8))
        })

        if (items.isEmpty()) {
            parent.addView(TextView(this).apply {
                text = "No reminders for this day."
                textSize = 13.5f
                setTextColor(TEXT_MUTED)
                background = roundedBg(CARD, CARD_BORDER, 14)
                setPadding(dp(14), dp(12), dp(14), dp(12))
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(14)
            })
            return
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(CARD, CARD_BORDER, 14)
            setPadding(dp(12), dp(4), dp(12), dp(4))
        }

        items.forEachIndexed { idx, resolved ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(4), dp(10), dp(4), dp(10))
            }
            val textCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            val tag = if (resolved.item.source == ReminderSource.CUSTOM) " • Repeating" else ""
            textCol.addView(TextView(this).apply {
                text = ReminderSchedulerLogic.formatTime12Hour(resolved.item.time) + tag
                textSize = 13f
                setTypeface(null, Typeface.BOLD)
                setTextColor(if (resolved.enabled) ACCENT else TEXT_MUTED)
            })
            textCol.addView(TextView(this).apply {
                text = resolved.item.text
                textSize = 14f
                setTextColor(if (resolved.enabled) TEXT_MAIN else TEXT_MUTED)
                setPadding(0, dp(2), dp(8), 0)
            })

            val sw = Switch(this).apply {
                isChecked = resolved.enabled
                setOnCheckedChangeListener { _, isChecked ->
                    store.setReminderEnabled(resolved.item.id, isChecked)
                    if (store.isEnabled()) {
                        ReminderAlarmManager.scheduleNext(applicationContext)
                    }
                    renderList()
                }
            }

            row.addView(textCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(sw)
            container.addView(row)

            if (idx < items.lastIndex) {
                container.addView(View(this).apply {
                    setBackgroundColor(CARD_BORDER)
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            }
        }

        parent.addView(container, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(16)
        })
    }

    private fun addCustomSection(parent: LinearLayout, customs: List<CustomReminder>) {
        parent.addView(TextView(this).apply {
            text = "My repeating reminders (on this phone)"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(TEXT_MAIN)
            setPadding(dp(2), dp(6), 0, dp(8))
        })

        if (customs.isEmpty()) {
            parent.addView(TextView(this).apply {
                text = "Tap + Add above to create your own repeating spoken reminder."
                textSize = 13.5f
                setTextColor(TEXT_MUTED)
                background = roundedBg(CARD, CARD_BORDER, 14)
                setPadding(dp(14), dp(12), dp(14), dp(12))
            })
            return
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(CARD, CARD_BORDER, 14)
            setPadding(dp(12), dp(4), dp(12), dp(4))
        }

        customs.forEachIndexed { idx, c ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(4), dp(10), dp(4), dp(10))
            }
            val textCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            textCol.addView(TextView(this).apply {
                text = "${ReminderSchedulerLogic.formatTime12Hour(c.time)} • ${formatDaysLabel(c.daysOfWeek)}"
                textSize = 13f
                setTypeface(null, Typeface.BOLD)
                setTextColor(if (c.enabled) ACCENT else TEXT_MUTED)
            })
            textCol.addView(TextView(this).apply {
                text = c.text
                textSize = 14f
                setTextColor(if (c.enabled) TEXT_MAIN else TEXT_MUTED)
                setPadding(0, dp(2), dp(8), 0)
            })

            val sw = Switch(this).apply {
                isChecked = c.enabled
                setOnCheckedChangeListener { _, checked ->
                    store.toggleCustomReminder(c.id, checked)
                    if (store.isEnabled()) ReminderAlarmManager.scheduleNext(applicationContext)
                    renderList()
                }
            }
            val del = Button(this).apply {
                text = "✕"
                setTextColor(DANGER)
                setBackgroundColor(Color.TRANSPARENT)
                setPadding(dp(8), dp(4), dp(8), dp(4))
                minWidth = 0
                minimumWidth = 0
                minHeight = 0
                minimumHeight = 0
                setOnClickListener {
                    store.deleteCustomReminder(c.id)
                    if (store.isEnabled()) ReminderAlarmManager.scheduleNext(applicationContext)
                    renderList()
                }
            }

            row.addView(textCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(sw)
            row.addView(del)
            container.addView(row)

            if (idx < customs.lastIndex) {
                container.addView(View(this).apply {
                    setBackgroundColor(CARD_BORDER)
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            }
        }

        parent.addView(container)
    }

    private fun formatDaysLabel(days: Set<Int>): String {
        if (days.size == 7) return "Every day"
        if (days == setOf(1, 2, 3, 4, 5)) return "Mon–Fri"
        if (days == setOf(6, 7)) return "Weekends"
        val names = mapOf(1 to "Mon", 2 to "Tue", 3 to "Wed", 4 to "Thu", 5 to "Fri", 6 to "Sat", 7 to "Sun")
        return days.sorted().mapNotNull { names[it] }.joinToString(", ")
    }

    // ------------------------------------------------------------------ Permissions & Enable flow
    private fun isBatteryOptimizationIgnored(): Boolean {
        val pm = getSystemService(PowerManager::class.java) ?: return true
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    private fun requestIgnoreBatteryOptimization() {
        try {
            startActivity(
                Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:$packageName")
                )
            )
        } catch (_: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (_: Exception) {
                Toast.makeText(this, "Open Android Settings > Apps > Jayvis 4U > Battery > Unrestricted.", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:$packageName")
                    )
                )
                return
            } catch (_: Exception) { }
        }
        Toast.makeText(this, "Exact alarms are already allowed on this Android version.", Toast.LENGTH_SHORT).show()
    }

    private fun openNotificationSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF)
            return
        }
        try {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                }
            )
        } catch (_: Exception) { }
    }

    private fun addReliabilityCard(parent: LinearLayout) {
        val batteryOk = isBatteryOptimizationIgnored()
        val exactOk = ReminderAlarmManager.canScheduleExact(this)
        val notifOk = hasNotificationPermission()
        val calOk = hasCalendarPermission()
        val allOk = batteryOk && exactOk && notifOk && calOk

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(
                if (allOk) CARD else WARN_BG,
                if (allOk) CARD_BORDER else Color.parseColor("#854D0E"),
                14
            )
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }

        card.addView(TextView(this).apply {
            text = if (allOk) "Wake-up reliability: Ready ✓" else "Wake-up reliability check"
            textSize = 14.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(if (allOk) OK_TEXT else WARN_TEXT)
        })

        if (!allOk) {
            card.addView(TextView(this).apply {
                text = "Tap Fix on any item below so 6:00 AM voice guidance wakes your sleeping phone."
                textSize = 12.5f
                setTextColor(WARN_TEXT)
                setPadding(0, dp(2), 0, dp(6))
            })
        }

        addReliabilityRow(
            card,
            label = "Battery (Unrestricted)",
            ok = batteryOk,
            statusOk = "Unrestricted ✓",
            statusBad = "Optimized — may sleep"
        ) { requestIgnoreBatteryOptimization() }

        addReliabilityRow(
            card,
            label = "Exact alarms",
            ok = exactOk,
            statusOk = "Allowed ✓",
            statusBad = "Off — may fire late"
        ) { openExactAlarmSettings() }

        addReliabilityRow(
            card,
            label = "Notifications",
            ok = notifOk,
            statusOk = "Allowed ✓",
            statusBad = "Off"
        ) { openNotificationSettings() }

        addReliabilityRow(
            card,
            label = "Calendar sync",
            ok = calOk,
            statusOk = "Allowed ✓",
            statusBad = "Off"
        ) { requestPermissions(arrayOf(Manifest.permission.READ_CALENDAR), REQ_CALENDAR) }

        parent.addView(
            card,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(14)
            }
        )
    }

    private fun addReliabilityRow(
        parent: LinearLayout,
        label: String,
        ok: Boolean,
        statusOk: String,
        statusBad: String,
        onFix: () -> Unit
    ) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(5), 0, dp(5))
        }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(TextView(this).apply {
            text = label
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(TEXT_MAIN)
        })
        col.addView(TextView(this).apply {
            text = if (ok) statusOk else statusBad
            textSize = 12f
            setTextColor(if (ok) OK_TEXT else WARN_TEXT)
        })
        row.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (!ok) {
            val fixBtn = Button(this).apply {
                text = "Fix"
                isAllCaps = false
                textSize = 12f
                setTextColor(TEXT_MAIN)
                background = roundedBg(Color.parseColor("#D97706"), Color.TRANSPARENT, 8)
                setPadding(dp(12), dp(5), dp(12), dp(5))
                minWidth = 0
                minimumWidth = 0
                minHeight = 0
                minimumHeight = 0
                setOnClickListener { onFix() }
            }
            row.addView(fixBtn)
        }
        parent.addView(row)
    }

    private fun hasNotificationPermission(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun hasCalendarPermission(): Boolean =
        checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    private fun missingPermissionsList(): List<String> {
        val list = mutableListOf<String>()
        if (!hasNotificationPermission()) list.add("Notifications")
        if (!hasCalendarPermission()) list.add("Calendar")
        if (!ReminderAlarmManager.canScheduleExact(this)) list.add("Exact alarms")
        return list
    }

    private fun beginEnableFlow() {
        store.setEnabled(true)
        onboardingInProgress = true
        stepPermissions()
    }

    private fun stepPermissions() {
        if (!hasNotificationPermission()) {
            AlertDialog.Builder(this)
                .setTitle("Allow Notifications")
                .setMessage("Jayvis shows a notification with the reminder text and a Stop button while speaking.")
                .setPositiveButton("Allow") { _, _ ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF)
                    }
                }
                .setNegativeButton("Not now") { _, _ -> stepCalendarPermission() }
                .setCancelable(false)
                .show()
            return
        }
        stepCalendarPermission()
    }

    private fun stepCalendarPermission() {
        if (!hasCalendarPermission()) {
            AlertDialog.Builder(this)
                .setTitle("Allow Calendar Access")
                .setMessage("Jayvis reads only private all-day calendar events that start with [jayvis-day]. All other events are ignored.")
                .setPositiveButton("Allow") { _, _ ->
                    requestPermissions(arrayOf(Manifest.permission.READ_CALENDAR), REQ_CALENDAR)
                }
                .setNegativeButton("Not now") { _, _ -> stepExactAlarmPermission() }
                .setCancelable(false)
                .show()
            return
        }
        stepExactAlarmPermission()
    }

    private fun stepExactAlarmPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !ReminderAlarmManager.canScheduleExact(this)) {
            AlertDialog.Builder(this)
                .setTitle("Allow Exact Alarms")
                .setMessage("To speak reminders right on time even when your screen is locked, please allow Alarms & reminders for Jayvis 4U.")
                .setPositiveButton("Open settings") { _, _ ->
                    onboardingInProgress = false
                    try {
                        startActivity(
                            Intent(
                                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.parse("package:$packageName")
                            )
                        )
                    } catch (_: Exception) {
                        refreshInBackground(showToast = false)
                    }
                }
                .setNegativeButton("Later") { _, _ ->
                    onboardingInProgress = false
                    refreshInBackground(showToast = false)
                }
                .setCancelable(false)
                .show()
            return
        }
        onboardingInProgress = false
        refreshInBackground(showToast = true)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        when (requestCode) {
            REQ_NOTIF -> if (onboardingInProgress) stepCalendarPermission() else renderList()
            REQ_CALENDAR -> if (onboardingInProgress) stepExactAlarmPermission() else refreshInBackground(showToast = false)
        }
    }

    private fun refreshInBackground(showToast: Boolean) {
        Thread {
            val sync = CalendarFeedSync.sync(applicationContext)
            if (store.isEnabled()) {
                ReminderAlarmManager.scheduleNext(applicationContext)
            }
            main.post {
                renderList()
                if (showToast) {
                    val msg = if (sync.ok) {
                        "Synced ${sync.itemsCount} reminders across ${sync.daysCount} days."
                    } else if (!hasCalendarPermission()) {
                        "Calendar permission is off. Showing saved & custom reminders."
                    } else {
                        "Could not read calendar right now. Using saved reminders."
                    }
                    Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                }
            }
        }.start()
    }

    // ------------------------------------------------------------------ Add repeating reminder dialog
    private fun showAddCustomDialog() {
        var selectedHour = 9
        var selectedMinute = 0
        val selectedDays = mutableSetOf(1, 2, 3, 4, 5, 6, 7)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(14), dp(20), dp(8))
        }

        val timeBtn = Button(this).apply {
            text = "Time: 9:00 AM  (tap to change)"
            isAllCaps = false
            setOnClickListener {
                TimePickerDialog(this@RemindersActivity, { _, h, m ->
                    selectedHour = h
                    selectedMinute = m
                    val t24 = String.format(Locale.US, "%02d:%02d", h, m)
                    text = "Time: ${ReminderSchedulerLogic.formatTime12Hour(t24)}  (tap to change)"
                }, selectedHour, selectedMinute, false).show()
            }
        }
        layout.addView(timeBtn)

        layout.addView(TextView(this).apply {
            text = "Repeat on days:"
            setPadding(0, dp(12), 0, dp(6))
        })

        val dayRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val labels = listOf(1 to "M", 2 to "T", 3 to "W", 4 to "T", 5 to "F", 6 to "S", 7 to "S")
        for ((iso, shortName) in labels) {
            val chip = Button(this).apply {
                text = shortName
                isAllCaps = false
                textSize = 12f
                minWidth = 0
                minimumWidth = 0
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(8), dp(6), dp(8), dp(6))
                fun styleChip() {
                    val on = iso in selectedDays
                    background = roundedBg(if (on) ACCENT else CARD, CARD_BORDER, 8)
                    setTextColor(if (on) BG else TEXT_MAIN)
                }
                styleChip()
                setOnClickListener {
                    if (iso in selectedDays) selectedDays.remove(iso) else selectedDays.add(iso)
                    styleChip()
                }
            }
            dayRow.addView(chip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(3)
            })
        }
        layout.addView(dayRow)

        layout.addView(TextView(this).apply {
            text = "What should Jayvis say?"
            setPadding(0, dp(12), 0, dp(4))
        })
        val sentenceInput = EditText(this).apply {
            hint = "e.g. Time to drink a glass of water."
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        }
        layout.addView(sentenceInput)

        AlertDialog.Builder(this)
            .setTitle("Add repeating reminder")
            .setView(layout)
            .setPositiveButton("Save") { _, _ ->
                val sentence = sentenceInput.text.toString().trim()
                if (sentence.isEmpty()) {
                    Toast.makeText(this, "Please enter a sentence to speak.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                if (selectedDays.isEmpty()) {
                    Toast.makeText(this, "Please pick at least one day.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val time24 = String.format(Locale.US, "%02d:%02d", selectedHour, selectedMinute)
                store.addCustomReminder(
                    CustomReminder(
                        id = UUID.randomUUID().toString().take(8),
                        time = time24,
                        daysOfWeek = selectedDays.toSet(),
                        text = sentence,
                        enabled = true
                    )
                )
                if (store.isEnabled()) ReminderAlarmManager.scheduleNext(applicationContext)
                renderList()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }
}
