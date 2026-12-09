package br.arthur.rainha.dpc

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle

/**
 * Handles QR / Setup Wizard provisioning (Android 7+ legacy action and Android 10+ compliance flow).
 * The QR's admin extras carry the management server URL and a single-use enrollment token. Nothing secret that
 * lasts beyond enrollment is ever placed in the QR code.
 */
class ProvisioningActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            addView(Ui.header(this@ProvisioningActivity, "Configuração do aparelho"))
            addView(Ui.text(this@ProvisioningActivity, "Aplicando política do dispositivo…", 18f).apply {
                setPadding(Ui.dp(context, 24), Ui.dp(context, 36), Ui.dp(context, 24), Ui.dp(context, 36))
            })
        })
        storeEnrollmentExtras()

        when (intent.action) {
            DevicePolicyManager.ACTION_GET_PROVISIONING_MODE -> returnProvisioningMode()
            DevicePolicyManager.ACTION_ADMIN_POLICY_COMPLIANCE,
            "android.app.action.PROVISION_MANAGED_DEVICE" -> completeProvisioning()

            else -> finish()
        }
    }

    private fun storeEnrollmentExtras() {
        val extras = provisioningExtras() ?: return
        val serverUrl = extras.getString("serverUrl")?.trim().orEmpty()
        val token = extras.getString("enrollmentToken")?.trim().orEmpty()
        val state = LocalState(this)
        if (serverUrl.startsWith("https://")) state.serverUrl = serverUrl
        if (token.length in 16..256) state.pendingEnrollmentToken = token
    }

    private fun provisioningExtras(): PersistableBundle? {
        val name = DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(name, PersistableBundle::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(name) as? PersistableBundle
        }
    }

    private fun returnProvisioningMode() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            setResult(RESULT_CANCELED)
            finish()
            return
        }
        val allowedModes = intent.getIntArrayExtra(
            DevicePolicyManager.EXTRA_PROVISIONING_ALLOWED_PROVISIONING_MODES
        )
        val fullyManagedMode = DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
        if (allowedModes != null && !allowedModes.contains(fullyManagedMode)) {
            setResult(RESULT_CANCELED)
            finish()
            return
        }
        val result = Intent().putExtra(
            DevicePolicyManager.EXTRA_PROVISIONING_MODE,
            fullyManagedMode
        ).putExtra(DevicePolicyManager.EXTRA_PROVISIONING_SKIP_EDUCATION_SCREENS, true)
        setResult(RESULT_OK, result)
        finish()
    }

    private fun completeProvisioning() {
        Thread {
            val ready = try {
                if (PolicyEngine.isDeviceOwner(this)) {
                    PolicyEngine.applyStored(this)
                    // Enrollment (and the server's policy) happens as soon as the network is available.
                    if (LocalState(this).pendingEnrollmentToken != null) Sync.runNow(this)
                    true
                } else {
                    false
                }
            } catch (e: Exception) {
                LocalState(this).lastError = e.message
                false
            }
            runOnUiThread {
                if (ready) {
                    setResult(RESULT_OK)
                    startActivity(Intent(this, KioskActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } else {
                    setResult(RESULT_CANCELED)
                }
                finish()
            }
        }.start()
    }
}
