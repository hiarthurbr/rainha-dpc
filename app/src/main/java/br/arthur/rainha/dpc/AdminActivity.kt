package br.arthur.rainha.dpc

import android.app.Activity
import android.graphics.Typeface
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.text.DateFormat
import java.util.Date

/**
 * On-device administration screen, reachable only after the administrator password. Shows the management status
 * and edits the policy, unless the server has made the policy read-only for this device.
 */
class AdminActivity : Activity() {
    private val appChecks = linkedMapOf<String, CheckBox>()
    private val editable = mutableListOf<View>()
    private val usbDebuggingLock = Any()
    @Volatile private var dashboardResumed = false
    private lateinit var homepage: EditText
    private lateinit var blocklist: EditText
    private lateinit var allowlist: EditText
    private lateinit var incognito: CheckBox
    private lateinit var kiosk: CheckBox
    private lateinit var statusBar: CheckBox
    private lateinit var restrictSettings: CheckBox
    private lateinit var blockUnlisted: CheckBox
    private lateinit var saveButton: Button

    override fun onResume() {
        super.onResume()
        if (!PolicyEngine.isDeviceOwner(this)) return
        synchronized(usbDebuggingLock) {
            dashboardResumed = true
            try {
                PolicyEngine.setUsbDebuggingAllowed(this, true)
            } catch (e: Exception) {
                toast("Não foi possível liberar a depuração USB: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    override fun onPause() {
        if (PolicyEngine.isDeviceOwner(this)) {
            synchronized(usbDebuggingLock) {
                dashboardResumed = false
                try {
                    PolicyEngine.setUsbDebuggingAllowed(this, false)
                } catch (e: Exception) {
                    toast("Não foi possível restringir a depuração USB: ${e.message ?: e.javaClass.simpleName}")
                }
            }
        }
        super.onPause()
    }

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        if (!PolicyEngine.isDeviceOwner(this)) {
            setContentView(messageView("Este app não é o administrador do dispositivo. Faça o provisionamento como totalmente gerenciado."))
            return
        }
        render()
    }

    private fun render() {
        val config = ConfigStore.load(this)
        val state = LocalState(this)
        val canEdit = ConfigStore.canEditLocally(this, config)

        val scroll = ScrollView(this)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(28))
        }
        scroll.addView(content)
        setContentView(scroll)
        editable.clear()
        appChecks.clear()

        content.addView(text("Configurações do dispositivo", 25f, bold = true))

        content.addView(section("Gerenciamento"))
        content.addView(text(managementText(state, config), 14f))
        if (state.isEnrolled) {
            content.addView(button("Sincronizar agora") { syncNow() })
        }
        content.addView(button("Configurar Wi-Fi") {
            startActivity(android.content.Intent(android.provider.Settings.ACTION_WIFI_SETTINGS))
        })
        content.addView(button(if (state.isEnrolled) "Reinscrever em outro servidor ou token" else "Conectar a um servidor") {
            showConnectDialog()
        })
        if (state.isEnrolled || !state.pendingEnrollmentToken.isNullOrBlank()) {
            content.addView(button("Passar para o modo local") { confirmSwitchToLocal() })
        }
        if (ConfigStore.source(this) == "remote" && !canEdit) {
            content.addView(text("A política deste aparelho é gerenciada pelo servidor e não pode ser alterada aqui.", 13f, bold = true))
        }

        content.addView(section("Aplicativos permitidos"))
        content.addView(text(
            "Somente os aplicativos marcados ficam disponíveis. Os demais são ocultados do aparelho. " +
                "O launcher ${PolicyEngine.KVAESITSO_PACKAGE} e este administrador são sempre mantidos.",
            13f
        ))
        blockUnlisted = checkbox("Bloquear todos os aplicativos não listados", config.blockUnlistedApps)
        content.addView(blockUnlisted)
        InstalledApps.launchableApps(this).forEach { info ->
            val packageName = info.activityInfo.packageName
            if (packageName == PolicyEngine.KVAESITSO_PACKAGE) return@forEach
            val check = CheckBox(this).apply {
                text = "${info.loadLabel(packageManager)}  ($packageName)"
                isChecked = config.allowedPackages.contains(packageName)
                textSize = 14f
            }
            appChecks[packageName] = check
            content.addView(check)
            editable += check
        }
        editable += blockUnlisted

        content.addView(section("Chrome"))
        homepage = editText("https://portal.exemplo.com", config.chromeHomepage, multiline = false).also {
            content.addView(text("Página inicial", 13f, bold = true))
            content.addView(it)
        }
        blocklist = editText("Um padrão por linha", config.chromeBlocklist.joinToString("\n"), multiline = true).also {
            content.addView(text("URLs bloqueadas", 13f, bold = true))
            content.addView(it)
        }
        allowlist = editText("Um padrão por linha", config.chromeAllowlist.joinToString("\n"), multiline = true).also {
            content.addView(text("Exceções", 13f, bold = true))
            content.addView(it)
        }
        incognito = checkbox("Desabilitar modo anônimo", config.disableChromeIncognito)
        content.addView(incognito)
        editable += listOf(homepage, blocklist, allowlist, incognito)

        content.addView(section("Bloqueios do dispositivo"))
        kiosk = checkbox("Modo quiosque (apenas o app permitido em primeiro plano)", config.kioskMode)
        statusBar = checkbox("Desabilitar barra de status e notificações", config.disableStatusBar)
        restrictSettings = checkbox("Bloquear configurações críticas (reset de fábrica, modo de segurança, contas, data/hora)", config.restrictSystemSettings)
        content.addView(kiosk)
        content.addView(statusBar)
        content.addView(restrictSettings)
        editable += listOf(kiosk, statusBar, restrictSettings)
        content.addView(text(
            "Reset de fábrica, modo de segurança, novos usuários, desinstalação e alterações de contas ficam bloqueados " +
                "quando as configurações críticas estão ativas. A depuração USB só é liberada enquanto esta tela está aberta.",
            12f
        ))

        content.addView(section("Senha de administrador"))
        content.addView(text(
            "Esta senha protege o acesso a esta tela. Use letras e números; símbolos deixam a senha mais forte.",
            13f
        ))
        content.addView(button("Alterar senha") {
            AdminAccess.change(this) { render() }
        })

        saveButton = button("Salvar e aplicar") { saveAndApply() }.also {
            content.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)).apply {
                topMargin = dp(22)
            })
            it.isEnabled = canEdit
        }
        editable.forEach { it.isEnabled = canEdit }
        content.addView(button("Voltar ao início") { finish() })
    }

    /** Runs a sync right now (no WorkManager queue or backoff) and reports what happened. */
    private fun syncNow() {
        toast("Sincronizando…")
        val appContext = applicationContext
        Thread {
            val message = try {
                synchronized(Sync.LOCK) { DeviceAgent.sync(appContext) }
                LocalState(appContext).lastError?.let { "Falhou: $it" } ?: "Sincronizado."
            } catch (e: Exception) {
                "Falhou: ${e.message ?: e.javaClass.simpleName}"
            }
            runOnUiThread {
                toast(message)
                render()
            }
        }.start()
    }

    /** Connects (or reconnects) this device to a management server with a new single-use enrollment token. */
    private fun showConnectDialog() {
        val state = LocalState(this)
        val server = editText("https://painel.exemplo.com", state.serverUrl.orEmpty(), multiline = false)
        val token = editText("Token de enrollment (do painel)", "", multiline = false).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(10), dp(20), 0)
            addView(text("URL do servidor (https)", 13f, bold = true))
            addView(server)
            addView(text("Token de enrollment", 13f, bold = true))
            addView(token)
        }
        val dialog = android.app.AlertDialog.Builder(this)
            .setTitle("Conectar ao servidor de gestão")
            .setMessage(
                "No painel, em Enrollment, gere um novo token (o QR contém o mesmo token). A política do servidor " +
                    "passará a valer neste aparelho."
            )
            .setView(form)
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Conectar", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val url = server.text.toString().trim().trimEnd('/')
                val value = token.text.toString().trim()
                val problem = when {
                    !(url.startsWith("https://") || (BuildConfig.DEBUG && url.startsWith("http://"))) -> "A URL precisa usar HTTPS."
                    value.length !in 16..256 -> "Token inválido (copie-o inteiro do painel)."
                    else -> null
                }
                if (problem != null) {
                    toast(problem)
                    return@setOnClickListener
                }
                LocalState(this).beginEnrollment(url, value)
                dialog.dismiss()
                Sync.runNow(this)
                toast("Conectando… a política do servidor chegará em instantes.")
                render()
            }
        }
        dialog.show()
    }

    private fun confirmSwitchToLocal() {
        android.app.AlertDialog.Builder(this)
            .setTitle("Passar para o modo local?")
            .setMessage(
                "O aparelho deixa de receber políticas e comandos do servidor e passa a ser gerenciado só por esta tela. " +
                    "A política atual continua valendo. No painel, aposente o dispositivo se não for reconectá-lo."
            )
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Passar para o modo local") { _, _ ->
                Sync.cancel(this)
                LocalState(this).disconnect()
                ConfigStore.switchToLocal(this)
                toast("Modo local ativado.")
                render()
            }
            .show()
    }

    private fun managementText(state: LocalState, config: PolicyConfig): String {
        val source = if (ConfigStore.source(this) == "remote") "Gerenciado pelo servidor" else "Modo local"
        val revision = ConfigStore.revision(this)?.let { " · revisão $it" }.orEmpty()
        val localChanges = if (ConfigStore.hasLocalChanges(this)) " · alterações locais feitas aqui" else ""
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

    private fun saveAndApply() {
        val config = PolicyConfig(
            allowedPackages = appChecks.filterValues { it.isChecked }.keys.toSet(),
            blockUnlistedApps = blockUnlisted.isChecked,
            kioskMode = kiosk.isChecked,
            disableStatusBar = statusBar.isChecked,
            restrictSystemSettings = restrictSettings.isChecked,
            allowLocalChanges = ConfigStore.load(this).allowLocalChanges,
            autoUpdateApp = ConfigStore.load(this).autoUpdateApp,
            checkinIntervalMinutes = ConfigStore.load(this).checkinIntervalMinutes,
            chromeHomepage = homepage.text.toString().trim(),
            chromeBlocklist = parseLines(blocklist.text.toString()),
            chromeAllowlist = parseLines(allowlist.text.toString()),
            disableChromeIncognito = incognito.isChecked
        )
        ConfigStore.saveLocal(this, config)
        toast("Aplicando política…")
        Thread {
            val message = try {
                val warnings = PolicyEngine.applyStored(this)
                if (warnings.isEmpty()) "Política aplicada." else "Aplicada com avisos: ${warnings.first()}"
            } catch (e: Exception) {
                "Não foi possível aplicar: ${e.message ?: e.javaClass.simpleName}"
            }
            synchronized(usbDebuggingLock) {
                if (dashboardResumed) {
                    runCatching { PolicyEngine.setUsbDebuggingAllowed(this, true) }
                }
            }
            runOnUiThread {
                toast(message)
                render()
            }
        }.start()
    }

    private fun parseLines(value: String): List<String> = value
        .lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.distinct().toList()

    private fun editText(hintText: String, value: String, multiline: Boolean): EditText = EditText(this).apply {
        hint = hintText
        setText(value)
        textSize = 14f
        setPadding(dp(10), dp(8), dp(10), dp(8))
        if (multiline) {
            minLines = 2
            maxLines = 6
            gravity = Gravity.TOP
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
        } else {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        }
    }

    private fun checkbox(label: String, checked: Boolean) = CheckBox(this).apply {
        text = label
        isChecked = checked
        textSize = 14f
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        setOnClickListener { onClick() }
    }

    private fun section(label: String) = TextView(this).apply {
        text = label
        textSize = 18f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(22), 0, dp(6))
    }

    private fun text(value: String, size: Float, bold: Boolean = false) = TextView(this).apply {
        text = value
        textSize = size
        if (bold) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(5), 0, dp(5))
    }

    private fun messageView(message: String) = TextView(this).apply {
        text = message
        textSize = 18f
        setPadding(dp(24), dp(36), dp(24), dp(36))
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()
}
