package br.arthur.rainha.dpc

import android.app.ActivityManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.BatteryManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

/** Outcome of one sync pass, mapped to WorkManager's retry/success semantics by [SyncWorker]. */
enum class SyncResult { DONE, RETRY }

/**
 * One pass of the management protocol: enroll (first time, using the QR token), then check in, verify and apply
 * any new policy, execute queued commands and report their results. Every pass re-applies the effective policy,
 * which keeps hidden apps correct as packages are installed or removed.
 */
object DeviceAgent {
    const val POLICY_FORMAT = "rainha-dpc.policy/v1"

    fun sync(context: Context): SyncResult {
        try {
            return syncOnce(context)
        } finally {
            // Whatever happened (applied policy, installed apps, an error to show), open screens should redraw.
            UiRefresh.notifyChanged(context)
        }
    }

    private fun syncOnce(context: Context): SyncResult {
        if (!PolicyEngine.isDeviceOwner(context)) return SyncResult.DONE
        val state = LocalState(context)
        return try {
            if (state.isEnrolled) checkin(context, state, followUp = true) else enroll(context, state)
        } catch (e: ServerException) {
            state.lastError = "Servidor: ${e.message}"
            // 4xx means the server rejected us for a reason a retry will not fix; 5xx may recover.
            if (e.code in 500..599) SyncResult.RETRY else SyncResult.DONE
        } catch (e: IOException) {
            // The exact exception tells DNS, TLS (wrong device clock) and timeout problems apart.
            state.lastError = "Sem conexão com o servidor de gestão (${e.javaClass.simpleName}: ${e.message ?: "sem detalhes"})"
            // An enrolled device simply tries again at the next periodic run; WorkManager's exponential backoff
            // would otherwise stretch to hours. A device still waiting to enroll keeps retrying.
            if (state.isEnrolled) SyncResult.DONE else SyncResult.RETRY
        } catch (e: Exception) {
            state.lastError = e.message ?: e.javaClass.simpleName
            SyncResult.DONE
        }
    }

    private fun enroll(context: Context, state: LocalState): SyncResult {
        val token = state.pendingEnrollmentToken ?: return SyncResult.DONE
        val serverUrl = state.serverUrl ?: return SyncResult.DONE
        val response = try {
            ServerClient(serverUrl, null).postJson(
                "/api/v1/enroll",
                JSONObject()
                    .put("enrollmentToken", token)
                    .put("enrollmentClaim", state.enrollmentClaim)
                    .put("device", deviceInfo())
            )
        } catch (e: ServerException) {
            if (e.code in 400..499) {
                // The token is single-use and time-limited; keeping it would only repeat the refusal.
                state.pendingEnrollmentToken = null
                state.lastError = "Inscrição recusada: ${e.message}. Gere um novo QR/token no painel e use " +
                    "\"Conectar a um servidor\" na tela de administração."
                return SyncResult.DONE
            }
            throw e
        }
        state.completeEnrollment(response.getString("deviceToken"))
        state.checkinIntervalMinutes = response.optInt("checkinIntervalMinutes", 15)
        applyEnvelope(context, response.getJSONObject("policy"))
        Sync.schedule(context, state.checkinIntervalMinutes)
        return checkin(context, state, followUp = false)
    }

    private fun checkin(context: Context, state: LocalState, followUp: Boolean): SyncResult {
        val client = ServerClient(state.serverUrl ?: return SyncResult.DONE, state.deviceToken ?: return SyncResult.DONE)
        val sent = state.pendingResults()
        val packages = userVisiblePackages(context)
        val body = JSONObject()
            .put("appliedRevision", state.appliedRevision ?: JSONObject.NULL)
            .put("forcePolicy", state.forcePolicy)
            .put("status", statusJson(context, state))
            .put("installedPackages", JSONArray(packages))
            .put("installedVersions", versionCodes(context, packages))
            .put("commandResults", sent)
        val response = client.postJson("/api/v1/checkin", body)

        // The server stored these results during the request above, so they are no longer pending.
        state.removeResults((0 until sent.length()).map { sent.getJSONObject(it).getString("id") }.toSet())
        state.lastCheckinAt = System.currentTimeMillis()

        val interval = response.optInt("checkinIntervalMinutes", state.checkinIntervalMinutes)
        if (interval != state.checkinIntervalMinutes) {
            state.checkinIntervalMinutes = interval
            Sync.schedule(context, interval)
        }

        // Apps the server asked to install come first, and the pass waits until every one is downloaded and installed:
        // the policy (which hides, shows and allows apps) must see the final set of installed packages.
        val commands = response.optJSONArray("commands")
        val installsRecorded = executeCommands(context, client, state, commands) { it == "install_app" }

        val newPolicy = response.optJSONObject("policy")
        newPolicy?.let {
            applyEnvelope(context, it)
            state.forcePolicy = false
        }
        val warnings = PolicyEngine.applyStored(context)
        state.appliedRevision = ConfigStore.revision(context)
        state.lastError = warnings.joinToString("; ").ifBlank { null }

        val othersRecorded = executeCommands(context, client, state, commands) { it != "install_app" }
        // Report back right away: results of commands, and the revision/local-changes status after a new policy,
        // so the panel does not show the old state until the next periodic check-in.
        if ((installsRecorded || othersRecorded || newPolicy != null) && followUp) return checkin(context, state, followUp = false)

        // Last step, after results were reported: installing the new version restarts this very process.
        val offer = response.optJSONObject("appUpdate")
        if (offer != null && ConfigStore.load(context).autoUpdateApp) SelfUpdater.update(context, client, state, offer)
        return SyncResult.DONE
    }

    /** Verifies the signature before anything is stored. A rejected policy leaves the current one in force. */
    private fun applyEnvelope(context: Context, envelope: JSONObject) {
        check(PolicySignature.hasPublicKey()) {
            "Este APK foi compilado sem a chave pública de assinatura (DPC_POLICY_PUBLIC_KEY); políticas remotas são recusadas."
        }
        val payload = envelope.getString("payload")
        check(PolicySignature.verify(payload, envelope.getString("signature"))) {
            "Política com assinatura inválida foi ignorada."
        }
        val signed = JSONObject(payload)
        check(signed.getString("format") == POLICY_FORMAT) { "Formato de política não suportado." }
        ConfigStore.saveRemote(
            context,
            PolicyConfig.fromJson(signed.getJSONObject("policy")),
            signed.getString("revision")
        )
    }

    private fun executeCommands(
        context: Context,
        client: ServerClient,
        state: LocalState,
        commands: JSONArray?,
        accept: (String) -> Boolean
    ): Boolean {
        if (commands == null) return false
        var recorded = false
        for (index in 0 until commands.length()) {
            val command = commands.getJSONObject(index)
            if (!accept(command.getString("type"))) continue
            val id = command.getString("id")
            val payload = command.optJSONObject("payload") ?: JSONObject()
            when (val outcome = CommandExecutor.execute(context, client, id, command.getString("type"), payload)) {
                is CommandExecutor.Outcome.Done -> {
                    state.addResult(id, outcome.succeeded, outcome.message)
                    recorded = true
                }
                CommandExecutor.Outcome.Deferred -> Unit
            }
        }
        return recorded
    }

    private fun deviceInfo(): JSONObject = JSONObject()
        .put("model", Build.MODEL)
        .put("manufacturer", Build.MANUFACTURER)
        .put("androidVersion", Build.VERSION.RELEASE)
        .put("sdkInt", Build.VERSION.SDK_INT)

    private fun statusJson(context: Context, state: LocalState): JSONObject {
        val status = JSONObject()
            .put("policySource", ConfigStore.source(context))
            .put("localChanges", ConfigStore.hasLocalChanges(context))
            .put("kioskActive", isLockTaskActive(context))
            .put("deviceOwner", PolicyEngine.isDeviceOwner(context))
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("appVersionCode", BuildConfig.VERSION_CODE)
        batteryPercent(context)?.let { status.put("batteryPercent", it) }
        state.lastError?.let { status.put("lastError", it) }
        return status
    }

    private fun isLockTaskActive(context: Context): Boolean {
        val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
        return activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    private fun batteryPercent(context: Context): Int? {
        val battery = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager ?: return null
        val value = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        return value.takeIf { it in 0..100 }
    }

    /** versionCode of each package, so the panel can tell which devices run an old version of an app. */
    private fun versionCodes(context: Context, packages: List<String>): JSONObject {
        val out = JSONObject()
        for (packageName in packages) {
            val code = InstalledApps.versionCode(context, packageName) ?: continue
            out.put(packageName, code)
        }
        return out
    }

    /** Packages a user can see or that are user-installed: what the server should know about. */
    private fun userVisiblePackages(context: Context): List<String> {
        val launchable = InstalledApps.launchablePackageNames(context)
        return context.packageManager.getInstalledApplications(0)
            .filter { it.flags and ApplicationInfo.FLAG_SYSTEM == 0 || it.packageName in launchable }
            .map { it.packageName }
            .plus(LocalState(context).hiddenByPolicy)
            .distinct()
            .sorted()
            .take(2000)
    }
}
