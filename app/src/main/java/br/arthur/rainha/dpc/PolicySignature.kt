package br.arthur.rainha.dpc

import android.util.Base64
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Verifies policy envelopes signed by the management server (ECDSA P-256 / SHA-256, DER signature).
 * The public key is compiled into the APK, so a compromised network path cannot inject a policy.
 * An APK built without a key refuses every remote policy.
 */
object PolicySignature {
    fun verify(payload: String, signatureBase64: String): Boolean {
        val keyBase64 = BuildConfig.POLICY_PUBLIC_KEY
        if (keyBase64.isBlank()) return false
        return try {
            val publicKey = KeyFactory.getInstance("EC")
                .generatePublic(X509EncodedKeySpec(Base64.decode(keyBase64, Base64.DEFAULT)))
            Signature.getInstance("SHA256withECDSA").run {
                initVerify(publicKey)
                update(payload.toByteArray(Charsets.UTF_8))
                verify(Base64.decode(signatureBase64, Base64.DEFAULT))
            }
        } catch (_: Exception) {
            false
        }
    }

    fun hasPublicKey(): Boolean = BuildConfig.POLICY_PUBLIC_KEY.isNotBlank()
}
