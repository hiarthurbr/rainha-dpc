package br.arthur.rainha.dpc

import android.app.Activity
import android.app.AlertDialog
import android.text.InputType
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast

/** Password dialogs for the local administrator: first-time setup, unlock, and change. */
object AdminAccess {

    /** Forces a password to be chosen. The dialog cannot be dismissed without one. */
    fun requireSetup(activity: Activity, onDone: () -> Unit): AlertDialog {
        val newPassword = passwordField(activity, "Nova senha (mín. ${AdminPasswordStore.MIN_LENGTH})")
        val confirm = passwordField(activity, "Confirmar senha")
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Defina a senha de administrador")
            .setMessage(
                "Ela protege as configurações locais do aparelho. Use pelo menos ${AdminPasswordStore.MIN_LENGTH} " +
                    "caracteres, com letras e números. Símbolos (! @ # $ %) deixam a senha mais forte. " +
                    "Guarde-a em local seguro: a recuperação remota é feita pelo servidor de gestão."
            )
            .setView(form(activity, newPassword, confirm))
            .setCancelable(false)
            .setPositiveButton("Salvar", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val password = newPassword.text.toString()
                val problem = AdminPasswordStore.problemWith(password)
                    ?: if (password != confirm.text.toString()) "A confirmação não confere." else null
                if (problem != null) {
                    toast(activity, problem)
                    return@setOnClickListener
                }
                if (!AdminPasswordStore.includesSymbol(password)) {
                    toast(activity, "Dica: inclua um símbolo para uma senha mais forte.")
                }
                AdminPasswordStore.set(activity, password)
                dialog.dismiss()
                onDone()
            }
        }
        dialog.show()
        return dialog
    }

    fun unlock(activity: Activity, onUnlocked: () -> Unit) {
        val password = passwordField(activity, "Senha de administrador")
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Acesso de administrador")
            .setMessage("Digite a senha de administrador para alterar as configurações locais.")
            .setView(password)
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Entrar", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                when (val result = AdminPasswordStore.verify(activity, password.text.toString())) {
                    AdminPasswordStore.Verification.Accepted -> {
                        dialog.dismiss()
                        onUnlocked()
                    }
                    AdminPasswordStore.Verification.Rejected -> toast(activity, "Senha incorreta.")
                    is AdminPasswordStore.Verification.LockedFor ->
                        toast(activity, "Muitas tentativas erradas. Aguarde ${result.seconds} s.")
                }
            }
        }
        dialog.show()
        password.requestFocus()
    }

    fun change(activity: Activity, onChanged: () -> Unit) {
        val current = passwordField(activity, "Senha atual")
        val newPassword = passwordField(activity, "Nova senha (mín. ${AdminPasswordStore.MIN_LENGTH})")
        val confirm = passwordField(activity, "Confirmar nova senha")
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Alterar senha de administrador")
            .setView(form(activity, current, newPassword, confirm))
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Alterar", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                when (val result = AdminPasswordStore.verify(activity, current.text.toString())) {
                    is AdminPasswordStore.Verification.LockedFor -> {
                        toast(activity, "Muitas tentativas erradas. Aguarde ${result.seconds} s.")
                        return@setOnClickListener
                    }
                    AdminPasswordStore.Verification.Rejected -> {
                        toast(activity, "Senha atual incorreta.")
                        return@setOnClickListener
                    }
                    AdminPasswordStore.Verification.Accepted -> Unit
                }
                val password = newPassword.text.toString()
                val problem = AdminPasswordStore.problemWith(password)
                    ?: if (password != confirm.text.toString()) "A confirmação não confere." else null
                if (problem != null) {
                    toast(activity, problem)
                    return@setOnClickListener
                }
                if (!AdminPasswordStore.includesSymbol(password)) {
                    toast(activity, "Dica: inclua um símbolo para uma senha mais forte.")
                }
                AdminPasswordStore.set(activity, password)
                dialog.dismiss()
                toast(activity, "Senha alterada.")
                onChanged()
            }
        }
        dialog.show()
    }

    private fun passwordField(activity: Activity, hint: String): EditText = EditText(activity).apply {
        this.hint = hint
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        textSize = 16f
    }

    private fun form(activity: Activity, vararg fields: EditText): LinearLayout = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        val padding = (20 * resources.displayMetrics.density).toInt()
        setPadding(padding, padding / 2, padding, 0)
        fields.forEach { field ->
            addView(field, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    private fun toast(activity: Activity, message: String) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
    }
}
