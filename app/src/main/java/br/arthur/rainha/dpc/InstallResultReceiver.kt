package br.arthur.rainha.dpc

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller

/** Receives the outcome of silent installs and uninstalls started by [CommandExecutor]. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val commandId = intent.getStringExtra(EXTRA_COMMAND_ID) ?: return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Not expected for a device owner, but if the system asks for confirmation, show it.
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(confirm)
            }
            return
        }

        val succeeded = status == PackageInstaller.STATUS_SUCCESS
        val detail = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        val message = if (succeeded) "Concluído" else "Falhou (código $status): $detail"
        LocalState(context).addResult(commandId, succeeded, message)
        // Report promptly, and re-apply the policy so a newly installed app is hidden right away if needed.
        Sync.runNow(context)
    }

    companion object {
        const val ACTION_RESULT = "br.arthur.rainha.dpc.INSTALL_RESULT"
        const val EXTRA_COMMAND_ID = "command_id"
    }
}
