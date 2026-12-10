package br.arthur.rainha.dpc

import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast

/** The managed HOME screen: lists only the apps the administrator allowed, and gates the admin screen by password. */
class KioskActivity : Activity() {
    private var setupDialog: AlertDialog? = null
    private var stopListening: (() -> Unit)? = null
    private var scroll: ScrollView? = null

    override fun onResume() {
        super.onResume()
        render()
        if (PolicyEngine.isDeviceOwner(this) && !AdminPasswordStore.isSet(this)) {
            if (setupDialog?.isShowing != true) {
                setupDialog = AdminAccess.requireSetup(this) { render() }
            }
        }
        enterLockTaskIfConfigured()
        // Apps installed by a sync (or by the system) take a moment to show up: redraw when something changes.
        stopListening?.invoke()
        stopListening = UiRefresh.listen(this) {
            render()
            enterLockTaskIfConfigured()
        }
    }

    override fun onPause() {
        stopListening?.invoke()
        stopListening = null
        super.onPause()
    }

    private fun render() {
        val config = ConfigStore.load(this)
        val state = LocalState(this)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(18), dp(16), dp(16))
        }
        state.lastError?.takeIf { state.isEnrolled }?.let {
            content.addView(Ui.notice(this, "Atenção: $it"), Ui.spaced(this, 0, 12))
        }

        if (!PolicyEngine.isDeviceOwner(this)) {
            content.addView(Ui.notice(this,
                "Este aparelho ainda não é gerenciado (device owner). Faça o provisionamento com o QR code gerado pelo painel."
            ), Ui.spaced(this, 0, 12))
        }

        val available = InstalledApps.launchableApps(this).filter {
            val packageName = it.activityInfo.packageName
            packageName != PolicyEngine.KVAESITSO_PACKAGE && config.allowedPackages.contains(packageName)
        }
        if (available.isEmpty()) {
            content.addView(Ui.card(this).apply {
                addView(Ui.text(this@KioskActivity,
                    "Nenhum aplicativo liberado. O administrador precisa permitir aplicativos na política do dispositivo.",
                    15f, muted = true))
            }, Ui.spaced(this, 0, 12))
        }

        available.forEach { info ->
            val packageName = info.activityInfo.packageName
            content.addView(Ui.appRow(this, info.loadIcon(packageManager), info.loadLabel(packageManager).toString()) {
                val launch = packageManager.getLaunchIntentForPackage(packageName)
                if (launch == null) {
                    toast("Não há tela inicial para $packageName")
                } else {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    try {
                        startActivity(launch)
                    } catch (e: Exception) {
                        toast("Não foi possível abrir o app: ${e.message}")
                    }
                }
            }, Ui.spaced(this, 0, 8))
        }

        val previousScroll = scroll?.scrollY ?: 0
        val scroll = ScrollView(this).apply { isFillViewport = true }
        this.scroll = scroll
        scroll.addView(content)
        scroll.post { scroll.scrollTo(0, previousScroll) }
        Ui.padForNavigationBar(scroll)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val gear = Ui.headerIconButton(this, R.drawable.ic_settings, "Configurações e status") { showSettingsDialog() }
        root.addView(Ui.header(this, "Dispositivo gerenciado", trailing = gear))
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
    }

    /** Status of the management plus the actions that used to live under the header: sync and administrator settings. */
    private fun showSettingsDialog() {
        val state = LocalState(this)
        val config = ConfigStore.load(this)
        val status = if (state.isEnrolled) ManagementStatus.describe(this, state, config)
        else "Modo local — sem servidor de gestão.\nApp ${BuildConfig.VERSION_NAME} (build ${BuildConfig.VERSION_CODE})"
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
        }
        body.addView(Ui.text(this, status, 14f, muted = true), Ui.spaced(this, 0, 12))
        var dialog: AlertDialog? = null
        if (state.isEnrolled) {
            lateinit var syncButton: android.widget.Button
            syncButton = Ui.button(this, "Sincronizar agora", Ui.Kind.PRIMARY) {
                syncButton.isEnabled = false
                syncButton.text = "Sincronizando…"
                Sync.syncNowAsync(this) { message ->
                    toast(message)
                    dialog?.dismiss()
                    render()
                }
            }
            body.addView(syncButton, Ui.spaced(this, 0, 8).apply { height = dp(48) })
        }
        body.addView(Ui.button(this, "Configurações do administrador", Ui.Kind.GHOST) {
            dialog?.dismiss()
            requestAdminAccess()
        }, Ui.spaced(this, 0, 8).apply { height = dp(48) })
        dialog = AlertDialog.Builder(this)
            .setTitle("Configurações")
            .setView(body)
            .setNegativeButton("Fechar", null)
            .show()
    }

    private fun requestAdminAccess() {
        if (!AdminPasswordStore.isSet(this)) {
            setupDialog = AdminAccess.requireSetup(this) { startActivity(Intent(this, AdminActivity::class.java)) }
            return
        }
        AdminAccess.unlock(this) {
            startActivity(Intent(this, AdminActivity::class.java))
        }
    }

    private fun enterLockTaskIfConfigured() {
        val config = ConfigStore.load(this)
        if (!PolicyEngine.isDeviceOwner(this)) return
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val activityManager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mode = activityManager.lockTaskModeState
        if (!config.lockTaskActive) {
            if (mode == ActivityManager.LOCK_TASK_MODE_LOCKED) {
                try {
                    stopLockTask()
                } catch (_: Exception) {
                    // The system may already have exited lock-task mode.
                }
            }
            return
        }
        if (!dpm.isLockTaskPermitted(packageName)) return
        if (mode == ActivityManager.LOCK_TASK_MODE_NONE) {
            try {
                startLockTask()
            } catch (_: Exception) {
                // Policy may be applied while the system is still finalizing provisioning.
            }
        }
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
