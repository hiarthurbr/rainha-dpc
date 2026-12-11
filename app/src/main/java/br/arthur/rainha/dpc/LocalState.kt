package br.arthur.rainha.dpc

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Device-side state for the management connection: enrollment identity, the policy revision last applied,
 * command results waiting to be reported, and the set of apps this app has hidden.
 */
class LocalState(context: Context) {
    private val prefs = context.getSharedPreferences("dpc_state", Context.MODE_PRIVATE)

    val isEnrolled: Boolean
        get() = !deviceToken.isNullOrBlank() && !serverUrl.isNullOrBlank()

    /** Server URL from the QR code, falling back to the URL compiled into the APK. */
    var serverUrl: String?
        get() = prefs.getString(KEY_SERVER_URL, null)?.takeIf { it.isNotBlank() }
            ?: BuildConfig.DEFAULT_SERVER_URL.takeIf { it.isNotBlank() }
        set(value) = write { putString(KEY_SERVER_URL, value) }

    var deviceToken: String?
        get() = prefs.getString(KEY_DEVICE_TOKEN, null)
        private set(value) = write { putString(KEY_DEVICE_TOKEN, value) }

    /** One-time token from the enrollment QR code. Cleared as soon as enrollment succeeds or is refused. */
    var pendingEnrollmentToken: String?
        get() = prefs.getString(KEY_ENROLLMENT_TOKEN, null)
        set(value) = write {
            putString(KEY_ENROLLMENT_TOKEN, value)
            remove(KEY_ENROLLMENT_CLAIM)
        }

    /**
     * Random proof of possession, created once per enrollment token and sent with every enroll attempt. If the
     * server consumed the token but the answer never arrived, the same claim lets it re-issue the device token
     * instead of refusing with "token is used".
     */
    val enrollmentClaim: String
        get() = prefs.getString(KEY_ENROLLMENT_CLAIM, null) ?: UUID.randomUUID().toString().also {
            write { putString(KEY_ENROLLMENT_CLAIM, it) }
        }

    /** Starts (or restarts) enrollment against [serverUrl] with a new single-use [token], dropping any old identity. */
    fun beginEnrollment(serverUrl: String, token: String) {
        write {
            remove(KEY_DEVICE_TOKEN)
            remove(KEY_APPLIED_REVISION)
            remove(KEY_FORCE_POLICY)
            remove(KEY_LAST_ERROR)
            putString(KEY_SERVER_URL, serverUrl)
            putString(KEY_ENROLLMENT_TOKEN, token)
            remove(KEY_ENROLLMENT_CLAIM)
        }
    }

    /** Leaves server management: forgets the server identity, any pending token and queued command results. */
    fun disconnect() {
        write {
            remove(KEY_DEVICE_TOKEN)
            remove(KEY_ENROLLMENT_TOKEN)
            remove(KEY_ENROLLMENT_CLAIM)
            remove(KEY_APPLIED_REVISION)
            remove(KEY_FORCE_POLICY)
            remove(KEY_LAST_ERROR)
            remove(KEY_LAST_CHECKIN)
            remove(KEY_RESULTS)
        }
    }

    var appliedRevision: String?
        get() = prefs.getString(KEY_APPLIED_REVISION, null)
        set(value) = write { putString(KEY_APPLIED_REVISION, value) }

    /** Set when local changes were discarded: the next check-in asks for the server's policy even if the revision matches. */
    var forcePolicy: Boolean
        get() = prefs.getBoolean(KEY_FORCE_POLICY, false)
        set(value) = write { putBoolean(KEY_FORCE_POLICY, value) }

    var checkinIntervalMinutes: Int
        get() = prefs.getInt(KEY_INTERVAL, 15)
        set(value) = write { putInt(KEY_INTERVAL, value) }

    var lastCheckinAt: Long
        get() = prefs.getLong(KEY_LAST_CHECKIN, 0L)
        set(value) = write { putLong(KEY_LAST_CHECKIN, value) }

    var lastError: String?
        get() = prefs.getString(KEY_LAST_ERROR, null)
        set(value) = write { putString(KEY_LAST_ERROR, value?.take(500)) }

    /** "versionCode:timestamp" of the last self-update attempt, so a failing update is not retried on every sync. */
    var lastUpdateAttempt: Pair<Int, Long>?
        get() = prefs.getString(KEY_UPDATE_ATTEMPT, null)?.split(':')?.takeIf { it.size == 2 }?.let {
            val code = it[0].toIntOrNull()
            val at = it[1].toLongOrNull()
            if (code != null && at != null) code to at else null
        }
        set(value) = write {
            if (value == null) remove(KEY_UPDATE_ATTEMPT) else putString(KEY_UPDATE_ATTEMPT, "${value.first}:${value.second}")
        }

    /** Epoch millis until which the administrator left USB debugging open (0 = closed). See [UsbDebugging]. */
    var usbDebuggingUntil: Long
        get() = prefs.getLong(KEY_USB_UNTIL, 0L)
        set(value) = write { putLong(KEY_USB_UNTIL, value) }

    /** Packages this app is currently hiding because the policy does not allow them. */
    var hiddenByPolicy: Set<String>
        get() = prefs.getStringSet(KEY_HIDDEN, emptySet())?.toSet() ?: emptySet()
        set(value) = write { putStringSet(KEY_HIDDEN, value.toSet()) }

    fun completeEnrollment(deviceToken: String) {
        write {
            putString(KEY_DEVICE_TOKEN, deviceToken)
            remove(KEY_ENROLLMENT_TOKEN)
            remove(KEY_ENROLLMENT_CLAIM)
        }
    }

    /** Forgets the server identity, for example after the server retired this device. */
    fun clearEnrollment() {
        write {
            remove(KEY_DEVICE_TOKEN)
            remove(KEY_APPLIED_REVISION)
            remove(KEY_FORCE_POLICY)
        }
    }

    /** Results of commands that finished on the device and have not yet been acknowledged by the server. */
    fun pendingResults(): JSONArray {
        val raw = prefs.getString(KEY_RESULTS, null) ?: return JSONArray()
        return runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
    }

    fun addResult(commandId: String, succeeded: Boolean, message: String) {
        val results = pendingResults()
        results.put(
            JSONObject()
                .put("id", commandId)
                .put("succeeded", succeeded)
                .put("message", message.take(500))
        )
        // Committed synchronously: a reboot may follow right after a result is recorded.
        prefs.edit().putString(KEY_RESULTS, results.toString()).commit()
    }

    fun removeResults(commandIds: Set<String>) {
        val kept = JSONArray()
        val results = pendingResults()
        for (index in 0 until results.length()) {
            val item = results.getJSONObject(index)
            if (item.getString("id") !in commandIds) kept.put(item)
        }
        prefs.edit().putString(KEY_RESULTS, kept.toString()).commit()
    }

    private fun write(change: SharedPreferences.Editor.() -> Unit) {
        prefs.edit().apply(change).commit()
    }

    companion object {
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_TOKEN = "device_token"
        private const val KEY_ENROLLMENT_TOKEN = "enrollment_token"
        private const val KEY_ENROLLMENT_CLAIM = "enrollment_claim"
        private const val KEY_APPLIED_REVISION = "applied_revision"
        private const val KEY_FORCE_POLICY = "force_policy"
        private const val KEY_INTERVAL = "checkin_interval"
        private const val KEY_LAST_CHECKIN = "last_checkin"
        private const val KEY_LAST_ERROR = "last_error"
        private const val KEY_HIDDEN = "hidden_by_policy"
        private const val KEY_USB_UNTIL = "usb_debugging_until"
        private const val KEY_RESULTS = "pending_results"
        private const val KEY_UPDATE_ATTEMPT = "update_attempt"
    }
}
