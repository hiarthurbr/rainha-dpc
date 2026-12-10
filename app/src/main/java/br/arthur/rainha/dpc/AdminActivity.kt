package br.arthur.rainha.dpc

import android.app.Activity
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/**
 * On-device administration screen, reachable only after the administrator password. Shows the management status
 * and edits the policy, unless the server has made the policy read-only for this device.
 */
class AdminActivity : Activity() {
    private val appChecks = linkedMapOf<String, CheckBox>()
    private val editable = mutableListOf<View>()
    private val usbDebuggingLock = Any()
    @Volatile private var dashboardResumed = false
    private var stopListening: (() -> Unit)? = null
    private var scroll: ScrollView? = null
    private var renderedForm: List<Any> = emptyList()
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
        stopListening?.invoke()
        stopListening = UiRefresh.listen(this) { refreshIfUntouched() }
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
        stopListening?.invoke()
        stopListening = null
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

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(18), dp(16), dp(28))
        }
        val previousScroll = scroll?.scrollY ?: 0
        val scroll = ScrollView(this).apply { isFillViewport = true }
        this.scroll = scroll
        scroll.post { scroll.scrollTo(0, previousScroll) }
        scroll.addView(content)
        Ui.padForNavigationBar(scroll)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(Ui.header(this, "Administração do aparelho"))
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        editable.clear()
        appChecks.clear()

        content.addView(Ui.eyebrow(this, "Rainha das Sete"))
        content.addView(text("Configurações do dispositivo", 24f, bold = true), spaced(2, 12))

        val management = card(content, "Gerenciamento")
        management.addView(text(managementText(state, config), 14f, muted = true))
        if (state.isEnrolled) {
            management.addView(button("Sincronizar agora", Ui.Kind.PRIMARY) { syncNow() })
        }
        if (state.isEnrolled) {
            management.addView(button(if (ConfigStore.hasLocalChanges(this)) "Descartar alterações locais e ressincronizar" else "Ressincronizar com a política do servidor", Ui.Kind.GHOST) {
                confirmDiscardLocalChanges()
            })
        }
        management.addView(button("Configurar Wi-Fi") {
            startActivity(android.content.Intent(android.provider.Settings.ACTION_WIFI_SETTINGS))
        })
        management.addView(button(if (state.isEnrolled) "Reinscrever em outro servidor ou token" else "Conectar a um servidor") {
            showConnectDialog()
        })
        if (state.isEnrolled || !state.pendingEnrollmentToken.isNullOrBlank()) {
            management.addView(button("Passar para o modo local", Ui.Kind.GHOST) { confirmSwitchToLocal() })
        }
        if (ConfigStore.source(this) == "remote" && !canEdit) {
            management.addView(spacerNotice("A política deste aparelho é gerenciada pelo servidor e não pode ser alterada aqui."))
        }

        val apps = card(content, "Aplicativos permitidos")
        apps.addView(text(
            "Marque os aplicativos que ficam disponíveis. Os demais são ocultados do aparelho (o sistema os mostra como \"não instalado para este usuário\"). " +
                "O launcher ${PolicyEngine.KVAESITSO_PACKAGE} e este administrador são sempre mantidos.",
            13f, muted = true
        ))
        blockUnlisted = checkbox("Bloquear todos os aplicativos não listados", config.blockUnlistedApps)
        apps.addView(blockUnlisted)
        editable += blockUnlisted
        InstalledApps.manageableApps(this).forEach { app ->
            if (app.packageName == PolicyEngine.KVAESITSO_PACKAGE) return@forEach
            val (row, check) = Ui.appCheckRow(this, app.icon, app.label, config.allowedPackages.contains(app.packageName))
            appChecks[app.packageName] = check
            content.addView(row, spaced(0, 8))
            editable += check
        }

        val chrome = card(content, "Chrome")
        homepage = editText("https://portal.exemplo.com", config.chromeHomepage, multiline = false).also {
            chrome.addView(text("Página inicial", 13f, bold = true))
            chrome.addView(it)
        }
        blocklist = editText("Um padrão por linha", config.chromeBlocklist.joinToString("\n"), multiline = true).also {
            chrome.addView(text("URLs bloqueadas", 13f, bold = true))
            chrome.addView(it)
        }
        allowlist = editText("Um padrão por linha", config.chromeAllowlist.joinToString("\n"), multiline = true).also {
            chrome.addView(text("Exceções", 13f, bold = true))
            chrome.addView(it)
        }
        incognito = checkbox("Desabilitar modo anônimo", config.disableChromeIncognito)
        chrome.addView(incognito)
        editable += listOf(homepage, blocklist, allowlist, incognito)

        val locks = card(content, "Bloqueios do dispositivo")
        kiosk = checkbox("Modo quiosque (apenas o app permitido em primeiro plano)", config.kioskMode)
        statusBar = checkbox("Desabilitar barra de status e notificações", config.disableStatusBar)
        restrictSettings = checkbox("Bloquear configurações críticas (reset de fábrica, modo de segurança, contas, data/hora)", config.restrictSystemSettings)
        locks.addView(kiosk)
        locks.addView(statusBar)
        locks.addView(restrictSettings)
        editable += listOf(kiosk, statusBar, restrictSettings)
        locks.addView(text(
            "Reset de fábrica, modo de segurança, novos usuários, desinstalação e alterações de contas ficam bloqueados " +
                "quando as configurações críticas estão ativas. A depuração USB só é liberada enquanto esta tela está aberta.",
            12f, muted = true
        ))

        val password = card(content, "Senha de administrador")
        password.addView(text(
            "Esta senha protege o acesso a esta tela. Use letras e números; símbolos deixam a senha mais forte.",
            13f, muted = true
        ))
        password.addView(button("Alterar senha") {
            AdminAccess.change(this) { render() }
        })

        saveButton = button("Salvar e aplicar", Ui.Kind.PRIMARY) { saveAndApply() }.also {
            content.addView(it)
            it.isEnabled = canEdit
            it.alpha = if (canEdit) 1f else 0.5f
        }
        editable.forEach { it.isEnabled = canEdit }
        appChecks.values.forEach { (it.parent as? View)?.alpha = if (canEdit) 1f else 0.6f }
        content.addView(button("Voltar ao início", Ui.Kind.GHOST) { finish() })
        renderedForm = formSnapshot()
    }

    /** Everything the administrator can edit on this screen, to tell whether they have unsaved changes. */
    private fun formSnapshot(): List<Any> = listOf(
        appChecks.mapValues { it.value.isChecked },
        homepage.text.toString(), blocklist.text.toString(), allowlist.text.toString(),
        incognito.isChecked, kiosk.isChecked, statusBar.isChecked, restrictSettings.isChecked, blockUnlisted.isChecked
    )

    /** A sync finished or a package changed: redraw, unless the administrator is in the middle of an edit. */
    private fun refreshIfUntouched() {
        if (formSnapshot() == renderedForm) render()
    }

    /** One white card per section, titled with the panel-style red eyebrow, appended to [content]. */
    private fun card(content: LinearLayout, title: String): LinearLayout =
        Ui.card(this, title).also { content.addView(it, spaced(0, 12)) }

    private fun spacerNotice(message: String) = Ui.notice(this, message).apply {
        layoutParams = spaced(10, 0)
    }

    private fun spaced(top: Int, bottom: Int) = Ui.spaced(this, top, bottom)

    /** Runs a sync right now (no WorkManager queue or backoff) and reports what happened. */
    private fun syncNow() {
        toast("Sincronizando…")
        Sync.syncNowAsync(this) { message ->
            toast(message)
            render()
        }
    }

    /** Drops what was changed on this device and pulls the server's policy again, whatever revision was applied. */
    private fun confirmDiscardLocalChanges() {
        android.app.AlertDialog.Builder(this)
            .setTitle("Descartar alterações locais?")
            .setMessage("As alterações feitas nesta tela serão perdidas e a política do servidor será aplicada novamente.")
            .setPositiveButton("Descartar e ressincronizar") { _, _ ->
                // The server only resends a revision the device has not applied; this flag makes it send it anyway,
                // and receiving it replaces the local policy and clears the "local changes" mark.
                LocalState(this).forcePolicy = true
                toast("Sincronizando…")
                Sync.syncNowAsync(this) { message ->
                    toast(message)
                    render()
                }
            }
            .setNegativeButton("Cancelar", null)
            .show()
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

    private fun managementText(state: LocalState, config: PolicyConfig): String = ManagementStatus.describe(this, state, config)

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

    private fun editText(hintText: String, value: String, multiline: Boolean): EditText =
        Ui.editText(this, hintText, value, multiline)

    private fun checkbox(label: String, checked: Boolean) = Ui.checkbox(this, label, checked)

    private fun button(label: String, kind: Ui.Kind = Ui.Kind.SECONDARY, onClick: () -> Unit) = Ui.button(this, label, kind, onClick)

    private fun text(value: String, size: Float, bold: Boolean = false, muted: Boolean = false) =
        Ui.text(this, value, size, bold, muted).apply { setPadding(0, dp(5), 0, dp(5)) }

    private fun messageView(message: String) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        addView(Ui.header(this@AdminActivity, "Administração do aparelho"))
        addView(Ui.text(this@AdminActivity, message, 18f).apply { setPadding(dp(24), dp(36), dp(24), dp(36)) })
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()
}
