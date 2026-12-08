package br.arthur.rainha.dpc

import android.content.Context
import android.util.Base64
import java.security.MessageDigest
import java.security.NoSuchAlgorithmException
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * The local administrator password that guards the on-device admin screen.
 *
 * It must contain letters and digits and is encouraged to include symbols. It is stored as a salted PBKDF2 hash.
 * After [FREE_ATTEMPTS] wrong guesses, further attempts are delayed exponentially (30 s up to 15 min).
 */
object AdminPasswordStore {
    const val MIN_LENGTH = 8
    const val MAX_LENGTH = 128
    private const val FREE_ATTEMPTS = 5
    private const val ITERATIONS = 120_000
    private const val KEY_BITS = 256
    private const val MAX_DELAY_MS = 15 * 60 * 1000L
    private const val BASE_DELAY_MS = 30 * 1000L
    private const val PREFS = "local_admin_password"
    private const val KEY_HASH = "hash"
    private const val KEY_FAILURES = "failures"
    private const val KEY_LOCKED_UNTIL = "locked_until"
    private const val SEPARATOR = "|"

    sealed class Verification {
        object Accepted : Verification()
        object Rejected : Verification()
        data class LockedFor(val seconds: Long) : Verification()
    }

    fun isSet(context: Context): Boolean = !prefs(context).getString(KEY_HASH, null).isNullOrEmpty()

    /** Returns the reason a password is not acceptable, or null if it is. */
    fun problemWith(password: String): String? = when {
        password.length < MIN_LENGTH -> "A senha precisa ter pelo menos $MIN_LENGTH caracteres."
        password.length > MAX_LENGTH -> "A senha é longa demais (máximo $MAX_LENGTH caracteres)."
        password.none { it.isLetter() } -> "Inclua pelo menos uma letra."
        password.none { it.isDigit() } -> "Inclua pelo menos um número."
        else -> null
    }

    /** Symbols are not required, but a password without any is reported as weaker in the UI. */
    fun includesSymbol(password: String): Boolean = password.any { !it.isLetterOrDigit() && !it.isWhitespace() }

    fun set(context: Context, password: String) {
        val problem = problemWith(password)
        require(problem == null) { problem.orEmpty() }
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val algorithm = preferredAlgorithm()
        val key = derive(password.toCharArray(), salt, ITERATIONS, algorithm)
        val stored = listOf(algorithm, ITERATIONS.toString(), encode(salt), encode(key)).joinToString(SEPARATOR)
        prefs(context).edit()
            .putString(KEY_HASH, stored)
            .putInt(KEY_FAILURES, 0)
            .remove(KEY_LOCKED_UNTIL)
            .commit()
    }

    fun verify(context: Context, password: String): Verification {
        val prefs = prefs(context)
        val now = System.currentTimeMillis()
        val lockedUntil = prefs.getLong(KEY_LOCKED_UNTIL, 0L)
        if (lockedUntil > now) return Verification.LockedFor((lockedUntil - now + 999) / 1000)

        val stored = prefs.getString(KEY_HASH, null) ?: return Verification.Rejected
        val matches = runCatching {
            val parts = stored.split(SEPARATOR)
            val expected = decode(parts[3])
            val actual = derive(password.toCharArray(), decode(parts[2]), parts[1].toInt(), parts[0])
            MessageDigest.isEqual(expected, actual)
        }.getOrDefault(false)

        if (matches) {
            prefs.edit().putInt(KEY_FAILURES, 0).remove(KEY_LOCKED_UNTIL).commit()
            return Verification.Accepted
        }

        val failures = prefs.getInt(KEY_FAILURES, 0) + 1
        val delay = if (failures >= FREE_ATTEMPTS) {
            val exponent = (failures - FREE_ATTEMPTS).coerceAtMost(10)
            minOf(BASE_DELAY_MS shl exponent, MAX_DELAY_MS)
        } else {
            0L
        }
        prefs.edit()
            .putInt(KEY_FAILURES, failures)
            .putLong(KEY_LOCKED_UNTIL, if (delay > 0) now + delay else 0L)
            .commit()
        return if (delay > 0) Verification.LockedFor(delay / 1000) else Verification.Rejected
    }

    /** Removes the password so the next visit to the admin screen asks for a new one. */
    fun clear(context: Context) {
        prefs(context).edit().remove(KEY_HASH).putInt(KEY_FAILURES, 0).remove(KEY_LOCKED_UNTIL).commit()
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun preferredAlgorithm(): String = try {
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        "PBKDF2WithHmacSHA256"
    } catch (_: NoSuchAlgorithmException) {
        // Older Android releases (7.x) lack PBKDF2-SHA256 in their default providers.
        "PBKDF2WithHmacSHA1"
    }

    private fun derive(password: CharArray, salt: ByteArray, iterations: Int, algorithm: String): ByteArray {
        val spec = PBEKeySpec(password, salt, iterations, KEY_BITS)
        return try {
            SecretKeyFactory.getInstance(algorithm).generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(value: String): ByteArray = Base64.decode(value, Base64.NO_WRAP)
}
