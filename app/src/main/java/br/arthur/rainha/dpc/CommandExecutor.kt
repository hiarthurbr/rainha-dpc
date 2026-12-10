package br.arthur.rainha.dpc

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Executes commands queued by the management server. Installs and uninstalls are asynchronous: the package
 * installer reports back through [InstallResultReceiver], which records the result for the next check-in.
 */
object CommandExecutor {
    sealed class Outcome {
        data class Done(val succeeded: Boolean, val message: String) : Outcome()

        /** The result will be recorded later by [InstallResultReceiver] (or the command reboots the device). */
        data object Deferred : Outcome()
    }

    /** How long a sync waits for one install to finish before moving on (the result is then recorded later). */
    private const val INSTALL_TIMEOUT_MINUTES = 5L
    private const val UNINSTALL_TIMEOUT_MINUTES = 2L
    const val UNINSTALL_SUFFIX = ":uninstall"

    /** Lets the sync thread wait for the asynchronous result that [InstallResultReceiver] receives. */
    object InstallWaiter {
        private class Slot { val latch = CountDownLatch(1); @Volatile var result: Pair<Boolean, String>? = null }
        private val slots = ConcurrentHashMap<String, Slot>()

        fun expect(commandId: String) { slots[commandId] = Slot() }

        /** Returns false when nobody is waiting (the process restarted, or the wait timed out): the caller records it itself. */
        fun complete(commandId: String, succeeded: Boolean, message: String): Boolean {
            val slot = slots[commandId] ?: return false
            slot.result = succeeded to message
            slot.latch.countDown()
            return true
        }

        fun await(commandId: String, minutes: Long): Pair<Boolean, String>? {
            val slot = slots[commandId] ?: return null
            return try {
                if (slot.latch.await(minutes, TimeUnit.MINUTES)) slot.result else null
            } finally {
                slots.remove(commandId)
            }
        }

        fun forget(commandId: String) { slots.remove(commandId) }
    }

    fun execute(
        context: Context,
        client: ServerClient,
        commandId: String,
        type: String,
        payload: JSONObject
    ): Outcome {
        return try {
            when (type) {
                "sync" -> Outcome.Done(true, "Sincronizado")
                "lock_now" -> {
                    PolicyEngine.lockScreen(context)
                    Outcome.Done(true, "Tela bloqueada")
                }
                "reboot" -> {
                    // Record the result first: the reboot ends this process before the worker could report it.
                    LocalState(context).addResult(commandId, true, "Reinicialização solicitada")
                    PolicyEngine.reboot(context)
                    Outcome.Deferred
                }
                "reset_local_password" -> {
                    AdminPasswordStore.clear(context)
                    Outcome.Done(true, "Senha local removida; o próximo acesso ao painel pedirá uma nova senha")
                }
                "install_app" -> installApp(context, client, commandId, payload)
                "uninstall_app" -> uninstallApp(context, commandId, payload)
                else -> Outcome.Done(false, "Comando desconhecido: $type")
            }
        } catch (e: Exception) {
            Outcome.Done(false, e.message ?: e.javaClass.simpleName)
        }
    }

    private fun installApp(context: Context, client: ServerClient, commandId: String, payload: JSONObject): Outcome {
        val packageName = payload.getString("packageName")
        if (packageName == context.packageName) {
            return Outcome.Done(false, "O DPC não pode reinstalar a si mesmo por comando.")
        }
        val apk = File(context.cacheDir, "install-$commandId.apk")
        return try {
            client.downloadVerified(
                location = payload.getString("url"),
                target = apk,
                expectedSha256 = payload.getString("sha256"),
                expectedSize = payload.getLong("size")
            )
            // Rollback: Android refuses to install an older version over a newer one, so the current one goes first
            // (its data is lost). The new file is already downloaded and verified at this point.
            if (payload.optBoolean("downgrade", false)) uninstallNewerVersion(context, commandId, packageName, payload.optLong("versionCode", -1))
            InstallWaiter.expect(commandId)
            installApk(context, apk, commandId, packageName)
            // Block until the installer reports back, so the sync applies the policy only after every app is in place.
            val result = InstallWaiter.await(commandId, INSTALL_TIMEOUT_MINUTES)
            if (result == null) Outcome.Deferred else Outcome.Done(result.first, result.second)
        } catch (e: Exception) {
            InstallWaiter.forget(commandId)
            apk.delete()
            Outcome.Done(false, "Instalação de $packageName falhou: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private fun uninstallNewerVersion(context: Context, commandId: String, packageName: String, targetVersion: Long) {
        val installed = InstalledApps.versionCode(context, packageName) ?: return
        if (targetVersion < 0 || installed <= targetVersion) return
        val waitId = "$commandId$UNINSTALL_SUFFIX"
        InstallWaiter.expect(waitId)
        val intent = Intent(context, InstallResultReceiver::class.java)
            .setAction(InstallResultReceiver.ACTION_RESULT)
            .putExtra(InstallResultReceiver.EXTRA_COMMAND_ID, waitId)
        val pending = PendingIntent.getBroadcast(context, waitId.hashCode(), intent, pendingIntentFlags())
        try {
            context.packageManager.packageInstaller.uninstall(packageName, pending.intentSender)
        } catch (e: Exception) {
            InstallWaiter.forget(waitId)
            throw e
        }
        val result = InstallWaiter.await(waitId, UNINSTALL_TIMEOUT_MINUTES)
        if (result == null || !result.first) {
            throw IllegalStateException("não foi possível desinstalar a versão atual antes do rollback (${result?.second ?: "sem resposta"})")
        }
    }

    /** Silent install: allowed because this app is the device owner. The result arrives via the broadcast. */
    internal fun installApk(context: Context, apk: File, commandId: String, packageName: String) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            .apply {
                setAppPackageName(packageName)
                // The device owner needs no confirmation; say so, so newer Android versions never ask for one.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        val sessionId = installer.createSession(params)
        try {
            installer.openSession(sessionId).use { session ->
                session.openWrite("base.apk", 0, apk.length()).use { output ->
                    apk.inputStream().use { input -> input.copyTo(output) }
                    session.fsync(output)
                }
                val intent = Intent(context, InstallResultReceiver::class.java)
                    .setAction(InstallResultReceiver.ACTION_RESULT)
                    .putExtra(InstallResultReceiver.EXTRA_COMMAND_ID, commandId)
                val pending = PendingIntent.getBroadcast(context, sessionId, intent, pendingIntentFlags())
                session.commit(pending.intentSender)
            }
        } catch (e: Exception) {
            installer.abandonSession(sessionId)
            throw e
        } finally {
            apk.delete()
        }
    }

    private fun uninstallApp(context: Context, commandId: String, payload: JSONObject): Outcome {
        val packageName = payload.getString("packageName")
        if (packageName == context.packageName || packageName == PolicyEngine.KVAESITSO_PACKAGE) {
            return Outcome.Done(false, "$packageName é protegido e não pode ser desinstalado.")
        }
        val intent = Intent(context, InstallResultReceiver::class.java)
            .setAction(InstallResultReceiver.ACTION_RESULT)
            .putExtra(InstallResultReceiver.EXTRA_COMMAND_ID, commandId)
        val pending = PendingIntent.getBroadcast(context, commandId.hashCode(), intent, pendingIntentFlags())
        context.packageManager.packageInstaller.uninstall(packageName, pending.intentSender)
        return Outcome.Deferred
    }

    private fun pendingIntentFlags(): Int {
        var flags = PendingIntent.FLAG_UPDATE_CURRENT
        // The system fills in status extras, so the intent must be mutable on Android 12+.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags = flags or PendingIntent.FLAG_MUTABLE
        return flags
    }
}
