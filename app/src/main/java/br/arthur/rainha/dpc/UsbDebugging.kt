package br.arthur.rainha.dpc

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.UserManager
import android.provider.Settings
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * USB debugging is off by default (the DISALLOW_DEBUGGING_FEATURES restriction also hides Developer options).
 * The administrator opens a time-boxed window on the admin screen; the window is stored on the device, so it
 * survives leaving the admin screen (to reach Settings), syncs that re-apply the policy and reboots. When it
 * ends, the restriction comes back, which also makes Android switch USB debugging off.
 */
object UsbDebugging {
    const val WINDOW_MINUTES = 60L
    private const val GUARD_WORK = "dpc-usb-guard"
    private const val WRITE_SECURE_SETTINGS = "android.permission.WRITE_SECURE_SETTINGS"

    data class Status(val openUntil: Long, val adbEnabled: Boolean, val developerOptions: Boolean) {
        val isOpen: Boolean get() = openUntil > System.currentTimeMillis()
    }

    fun status(context: Context): Status {
        val resolver = context.contentResolver
        return Status(
            openUntil = LocalState(context).usbDebuggingUntil,
            adbEnabled = Settings.Global.getInt(resolver, Settings.Global.ADB_ENABLED, 0) == 1,
            developerOptions = Settings.Global.getInt(resolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
        )
    }

    /** Called by the policy engine on every apply: the restriction follows the stored window, never the policy. */
    fun enforce(context: Context, dpm: DevicePolicyManager, admin: ComponentName) {
        val open = LocalState(context).usbDebuggingUntil > System.currentTimeMillis()
        if (open) dpm.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
        else dpm.addUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
    }

    /**
     * Opens (or renews) the window and tries to switch everything on: lifts the restriction, turns on Developer
     * options and USB debugging. Returns what could not be done automatically, in words for the administrator.
     */
    fun open(context: Context): List<String> {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        check(dpm.isDeviceOwnerApp(context.packageName)) {
            "Este app precisa ser o administrador do dispositivo para gerenciar a depuração USB."
        }
        val admin = PolicyEngine.adminComponent(context)
        LocalState(context).usbDebuggingUntil = System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(WINDOW_MINUTES)
        dpm.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
        scheduleGuard(context)

        val notes = mutableListOf<String>()
        try {
            // A device owner cannot flip DEVELOPMENT_SETTINGS_ENABLED through DevicePolicyManager (deprecated), but it
            // can grant itself the permission to write it directly. Some Android builds refuse the grant.
            if (context.checkSelfPermission(WRITE_SECURE_SETTINGS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                dpm.setPermissionGrantState(
                    admin, context.packageName, WRITE_SECURE_SETTINGS, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                )
            }
            Settings.Global.putInt(context.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 1)
        } catch (e: Exception) {
            notes += "Não consegui ativar as Opções do desenvolvedor sozinho (${e.javaClass.simpleName}). " +
                "Em Configurações > Sobre o telefone, toque 7 vezes em \"Número da versão\"."
        }
        try {
            dpm.setGlobalSetting(admin, Settings.Global.ADB_ENABLED, "1")
        } catch (e: Exception) {
            notes += "Não consegui ligar a depuração USB sozinho (${e.javaClass.simpleName}). " +
                "Ligue em Configurações > Opções do desenvolvedor > Depuração USB."
        }
        val status = status(context)
        if (notes.isEmpty() && !status.adbEnabled) {
            notes += "A restrição foi liberada, mas a depuração USB ainda aparece desligada: ligue em Opções do desenvolvedor."
        }
        return notes
    }

    /** Closes the window now: the restriction comes back and Android switches USB debugging off. */
    fun close(context: Context) {
        LocalState(context).usbDebuggingUntil = 0L
        WorkManager.getInstance(context).cancelUniqueWork(GUARD_WORK)
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        check(dpm.isDeviceOwnerApp(context.packageName)) {
            "Este app precisa ser o administrador do dispositivo para gerenciar a depuração USB."
        }
        dpm.addUserRestriction(PolicyEngine.adminComponent(context), UserManager.DISALLOW_DEBUGGING_FEATURES)
    }

    /** Runs when the window ends (and as a safety net from syncs): puts the restriction back if the window is over. */
    fun expireIfDue(context: Context) {
        val state = LocalState(context)
        val until = state.usbDebuggingUntil
        if (until == 0L || until > System.currentTimeMillis()) return
        state.usbDebuggingUntil = 0L
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        if (!dpm.isDeviceOwnerApp(context.packageName)) return
        dpm.addUserRestriction(PolicyEngine.adminComponent(context), UserManager.DISALLOW_DEBUGGING_FEATURES)
    }

    private fun scheduleGuard(context: Context) {
        val request = OneTimeWorkRequestBuilder<UsbGuardWorker>()
            // A little past the window so the stored deadline has certainly passed when the worker runs.
            .setInitialDelay(WINDOW_MINUTES * 60 + 5, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork(GUARD_WORK, androidx.work.ExistingWorkPolicy.REPLACE, request)
    }
}

class UsbGuardWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        UsbDebugging.expireIfDue(applicationContext)
        return Result.success()
    }
}
