package br.arthur.rainha.dpc

import org.json.JSONObject
import java.io.File
import android.content.Context

/**
 * Keeps this app up to date. The server announces the newest published APK in the check-in answer; the app then
 * downloads it, verifies SHA-256 and size, and installs it silently (it is the device owner).
 *
 * Safety nets, in addition to the checksum: Android itself only installs an APK signed with the same key as the
 * installed app and with a higher version code, so an APK from anyone else is rejected by the system.
 */
object SelfUpdater {
    /** Command id used with the install result broadcast; it is not a server command, so no result is reported. */
    const val COMMAND_ID = "self-update"

    /** A failed attempt for the same version is retried only after this long (a new version is tried at once). */
    private const val RETRY_AFTER_MS = 6 * 60 * 60 * 1000L
    private const val MAX_APK_BYTES = 200L * 1024 * 1024

    private fun apkFile(context: Context) = File(context.cacheDir, "self-update.apk")

    /** Parsed offer; null when it is malformed or not newer than the running version. */
    internal data class Offer(val versionCode: Int, val versionName: String, val sha256: String, val size: Long, val url: String)

    internal fun parse(offer: JSONObject, currentVersionCode: Int): Offer? {
        val code = offer.optInt("versionCode", 0)
        val sha256 = offer.optString("sha256", "")
        val size = offer.optLong("size", 0)
        val url = offer.optString("url", "")
        if (code <= currentVersionCode) return null
        if (!Regex("[0-9a-fA-F]{64}").matches(sha256)) return null
        if (size !in 1..MAX_APK_BYTES) return null
        if (!url.startsWith("/") && !url.startsWith("https://")) return null
        return Offer(code, offer.optString("versionName", code.toString()), sha256, size, url)
    }

    fun update(context: Context, client: ServerClient, state: LocalState, offerJson: JSONObject) {
        val offer = parse(offerJson, BuildConfig.VERSION_CODE) ?: return
        val previous = state.lastUpdateAttempt
        if (previous != null && previous.first == offer.versionCode && System.currentTimeMillis() - previous.second < RETRY_AFTER_MS) return

        // Recorded before installing: the install restarts this process, so nothing after it is guaranteed to run.
        state.lastUpdateAttempt = offer.versionCode to System.currentTimeMillis()
        val apk = apkFile(context)
        try {
            client.downloadVerified(offer.url, apk, offer.sha256, offer.size)
            // Hands the file to the system installer and deletes it; the answer arrives in InstallResultReceiver.
            CommandExecutor.installApk(context, apk, COMMAND_ID, context.packageName)
        } catch (e: Exception) {
            apk.delete()
            state.lastError = "Atualização para ${offer.versionName} falhou: ${e.message ?: e.javaClass.simpleName}"
        }
    }
}
