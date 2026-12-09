package br.arthur.rainha.dpc

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Re-applies the stored policy and re-arms the sync schedule after a reboot and after this app was updated
 * (a self-update replaces the package and stops its processes; WorkManager's schedule is kept, but the sync that
 * reports the new version should not wait for the next period).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!PolicyEngine.isDeviceOwner(context)) return
        val pendingResult = goAsync()
        Thread {
            try {
                // Restrictions and app hiding are not persisted by Android across every OEM build; reapply them.
                PolicyEngine.applyStored(context)
                val state = LocalState(context)
                if (state.isEnrolled) {
                    Sync.schedule(context, state.checkinIntervalMinutes)
                    Sync.runNow(context)
                }
            } catch (e: Exception) {
                // Do not crash the boot path; the error is shown in the admin screen and retried on sync.
                LocalState(context).lastError = e.message
            } finally {
                pendingResult.finish()
            }
        }.start()
    }
}
