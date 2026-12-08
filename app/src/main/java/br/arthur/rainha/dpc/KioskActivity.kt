package br.arthur.rainha.dpc

import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.util.Date

/** The managed HOME screen: lists only the apps the administrator allowed, and gates the admin screen by password. */
class KioskActivity : Activity() {
    private var setupDialog: AlertDialog? = null

    override fun onResume() {
        super.onResume()
        render()
        if (PolicyEngine.isDeviceOwner(this) && !AdminPasswordStore.isSet(this)) {
            if (setupDialog?.isShowing != true) {
                setupDialog = AdminAccess.requireSetup(this) { render() }
            }
        }
        enterLockTaskIfConfigured()
    }

    private fun render() {
        val config = ConfigStore.load(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(26), dp(20), dp(20))
        }
        root.addView(TextView(this).apply {
            text = "Aplicativos"
            textSize = 26f
            setPadding(0, 0, 0, dp(4))
        })
        root.addView(TextView(this).apply {
            text = statusLine()
            textSize = 13f
            setPadding(0, 0, 0, dp(12))
        })

        if (!PolicyEngine.isDeviceOwner(this)) {
            root.addView(TextView(this).apply {
                text = "Este aparelho ainda não é gerenciado (device owner). Faça o provisionamento com o QR code gerado pelo painel."
                textSize = 15f
            })
        }

        val available = InstalledApps.launchableApps(this).filter {
            val packageName = it.activityInfo.packageName
            packageName != PolicyEngine.KVAESITSO_PACKAGE && config.allowedPackages.contains(packageName)
        }
        if (available.isEmpty()) {
            root.addView(TextView(this).apply {
                text = "Nenhum aplicativo liberado. O administrador precisa permitir aplicativos na política do dispositivo."
                textSize = 15f
                setPadding(0, dp(16), 0, dp(16))
            })
        }

        available.forEach { info ->
            val packageName = info.activityInfo.packageName
            val appButton = Button(this).apply {
                text = "${info.loadLabel(packageManager)}\n$packageName"
                textSize = 14f
                gravity = Gravity.CENTER_VERTICAL or Gravity.START
                setOnClickListener {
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
                }
            }
            root.addView(appButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(64)).apply {
                bottomMargin = dp(8)
            })
        }

        val spacer = TextView(this)
        root.addView(spacer, LinearLayout.LayoutParams(1, 0, 1f))
        root.addView(Button(this).apply {
            text = "Configurações do administrador"
            setOnClickListener { requestAdminAccess() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)))

        val scroll = ScrollView(this)
        scroll.addView(root)
        setContentView(scroll)
    }

    private fun statusLine(): String {
        val state = LocalState(this)
        if (!state.isEnrolled) return "Modo local — sem servidor de gestão."
        val checkin = state.lastCheckinAt
        val lastContact = if (checkin > 0) DateFormat.format("dd/MM HH:mm", Date(checkin)).toString() else "nunca"
        val error = state.lastError?.let { " · atenção: $it" }.orEmpty()
        return "Gerenciado pelo servidor · último contato: $lastContact$error"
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
        if (!config.kioskMode) {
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
