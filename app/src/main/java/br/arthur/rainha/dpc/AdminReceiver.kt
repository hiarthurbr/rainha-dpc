package br.arthur.rainha.dpc

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

class AdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        // Establish the policy as soon as this app becomes administrator; pending enrollment is handled by sync.
        if (!PolicyEngine.isDeviceOwner(context)) return
        Thread {
            try {
                PolicyEngine.applyStored(context)
            } catch (e: Exception) {
                LocalState(context).lastError = e.message
            }
        }.start()
        val state = LocalState(context)
        if (state.isEnrolled || !state.pendingEnrollmentToken.isNullOrBlank()) Sync.runNow(context)
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        "Desativar a administração remove o gerenciamento e as restrições da empresa. Confirme apenas se o administrador autorizar."
}
