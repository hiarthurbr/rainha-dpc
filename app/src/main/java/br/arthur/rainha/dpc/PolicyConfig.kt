package br.arthur.rainha.dpc

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * The policy this device enforces. The same shape is produced by the management server (see web/lib/policy.ts),
 * so a policy received from the server and a policy edited on the device are interchangeable.
 */
data class PolicyConfig(
    /** Packages the administrator allows. Everything else launchable (or user-installed) is hidden when [blockUnlistedApps] is set. */
    val allowedPackages: Set<String> = DEFAULT_ALLOWED_PACKAGES,
    val blockUnlistedApps: Boolean = true,
    val kioskMode: Boolean = true,
    val disableStatusBar: Boolean = true,
    val restrictSystemSettings: Boolean = true,
    /** When the policy comes from the server, this decides whether the on-device admin screen may change it. */
    val allowLocalChanges: Boolean = true,
    /** Whether this app downloads and installs the newer version of itself that the server announces. */
    val autoUpdateApp: Boolean = true,
    val checkinIntervalMinutes: Int = 15,
    val chromeHomepage: String = "",
    val chromeBlocklist: List<String> = emptyList(),
    val chromeAllowlist: List<String> = emptyList(),
    val disableChromeIncognito: Boolean = true
) {
    /**
     * Whether the device is pinned to the allowed apps with lock-task mode. Android hides the quick settings panel
     * while lock-task notifications are on, so a policy that allows the status bar (notifications and quick
     * settings) cannot also lock the task: the home screen and the allowed-apps list still limit what is usable.
     */
    val lockTaskActive: Boolean get() = kioskMode && disableStatusBar

    fun toJson(): JSONObject = JSONObject()
        .put("allowedPackages", JSONArray(allowedPackages.sorted()))
        .put("blockUnlistedApps", blockUnlistedApps)
        .put("kioskMode", kioskMode)
        .put("disableStatusBar", disableStatusBar)
        .put("restrictSystemSettings", restrictSystemSettings)
        .put("allowLocalChanges", allowLocalChanges)
        .put("autoUpdateApp", autoUpdateApp)
        .put("checkinIntervalMinutes", checkinIntervalMinutes)
        .put(
            "chrome",
            JSONObject()
                .put("homepage", chromeHomepage)
                .put("blocklist", JSONArray(chromeBlocklist))
                .put("allowlist", JSONArray(chromeAllowlist))
                .put("disableIncognito", disableChromeIncognito)
        )

    companion object {
        /** Reads a policy document. Missing fields fall back to the defaults above; unknown fields are ignored. */
        fun fromJson(json: JSONObject): PolicyConfig {
            val defaults = PolicyConfig()
            val chrome = json.optJSONObject("chrome") ?: JSONObject()
            return PolicyConfig(
                allowedPackages = stringList(json.optJSONArray("allowedPackages")).toSet(),
                blockUnlistedApps = json.optBoolean("blockUnlistedApps", defaults.blockUnlistedApps),
                kioskMode = json.optBoolean("kioskMode", defaults.kioskMode),
                disableStatusBar = json.optBoolean("disableStatusBar", defaults.disableStatusBar),
                restrictSystemSettings = json.optBoolean("restrictSystemSettings", defaults.restrictSystemSettings),
                allowLocalChanges = json.optBoolean("allowLocalChanges", defaults.allowLocalChanges),
                autoUpdateApp = json.optBoolean("autoUpdateApp", defaults.autoUpdateApp),
                checkinIntervalMinutes = json.optInt("checkinIntervalMinutes", defaults.checkinIntervalMinutes)
                    .coerceIn(15, 1440),
                chromeHomepage = chrome.optString("homepage", ""),
                chromeBlocklist = stringList(chrome.optJSONArray("blocklist")),
                chromeAllowlist = stringList(chrome.optJSONArray("allowlist")),
                disableChromeIncognito = chrome.optBoolean("disableIncognito", defaults.disableChromeIncognito)
            )
        }

        private fun stringList(array: JSONArray?): List<String> {
            if (array == null) return emptyList()
            return (0 until array.length()).mapNotNull { index ->
                array.optString(index, "").trim().takeIf { it.isNotEmpty() }
            }.distinct()
        }
    }
}

/**
 * Persisted policy plus where it came from. [source] is "local" for a standalone device, or "remote" when the
 * policy was received from the management server. [localChanges] marks a remote policy edited on the device.
 */
object ConfigStore {
    private const val PREFS = "managed_policy"
    private const val KEY_JSON = "policy_json"
    private const val KEY_SOURCE = "policy_source"
    private const val KEY_REVISION = "policy_revision"
    private const val KEY_LOCAL_CHANGES = "local_changes"

    fun load(context: Context): PolicyConfig {
        val raw = prefs(context).getString(KEY_JSON, null) ?: return PolicyConfig()
        return runCatching { PolicyConfig.fromJson(JSONObject(raw)) }.getOrElse { PolicyConfig() }
    }

    fun source(context: Context): String = prefs(context).getString(KEY_SOURCE, "local") ?: "local"

    fun revision(context: Context): String? = prefs(context).getString(KEY_REVISION, null)

    fun hasLocalChanges(context: Context): Boolean = prefs(context).getBoolean(KEY_LOCAL_CHANGES, false)

    /** Stores a policy edited on the device. On a managed device this is recorded as a local change. */
    fun saveLocal(context: Context, config: PolicyConfig) {
        val managed = source(context) == "remote"
        prefs(context).edit()
            .putString(KEY_JSON, config.toJson().toString())
            .putBoolean(KEY_LOCAL_CHANGES, managed)
            .commit()
    }

    /** Stores a policy received from the server, replacing whatever was on the device. */
    fun saveRemote(context: Context, config: PolicyConfig, revision: String) {
        prefs(context).edit()
            .putString(KEY_JSON, config.toJson().toString())
            .putString(KEY_SOURCE, "remote")
            .putString(KEY_REVISION, revision)
            .putBoolean(KEY_LOCAL_CHANGES, false)
            .commit()
    }

    /**
     * Leaves server management: keeps the policy currently applied but makes it a local one again, so the
     * on-device admin screen can edit it freely.
     */
    fun switchToLocal(context: Context) {
        prefs(context).edit()
            .putString(KEY_SOURCE, "local")
            .remove(KEY_REVISION)
            .putBoolean(KEY_LOCAL_CHANGES, false)
            .commit()
    }

    /** Whether the on-device admin screen may change the policy right now. */
    fun canEditLocally(context: Context, config: PolicyConfig = load(context)): Boolean =
        source(context) != "remote" || config.allowLocalChanges

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

/** Enabled out of the box: RSCJA scanner, InfoWedge and the system launcher. Mirrors DEFAULT_ALLOWED_PACKAGES in web/lib/policy.ts. */
val DEFAULT_ALLOWED_PACKAGES: Set<String> = setOf("com.android.launcher3", "com.rscja.infowedge", "com.rscja.scanner")
