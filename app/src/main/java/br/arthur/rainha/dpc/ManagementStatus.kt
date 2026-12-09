package br.arthur.rainha.dpc

import android.content.Context
import java.text.DateFormat
import java.util.Date

/** Human-readable summary of how this device is managed; shown in the admin screen and in the kiosk's settings dialog. */
object ManagementStatus {
    fun describe(context: Context, state: LocalState, config: PolicyConfig): String {
        val source = if (ConfigStore.source(context) == "remote") "Gerenciado pelo servidor" else "Modo local"
        val revision = ConfigStore.revision(context)?.let { " · revisão $it" }.orEmpty()
        val localChanges = if (ConfigStore.hasLocalChanges(context)) " · alterações locais feitas aqui" else ""
        val checkin = if (state.lastCheckinAt > 0) {
            " · último contato ${DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(state.lastCheckinAt))}"
        } else {
            ""
        }
        val error = state.lastError?.let { "\nAtenção: $it" }.orEmpty()
        val blocking = if (config.blockUnlistedApps) "" else "\nBloqueio de apps não listados está desativado."
        val version = "\nApp ${BuildConfig.VERSION_NAME} (build ${BuildConfig.VERSION_CODE})"
        return "$source$revision$localChanges$checkin$version$error$blocking"
    }
}
