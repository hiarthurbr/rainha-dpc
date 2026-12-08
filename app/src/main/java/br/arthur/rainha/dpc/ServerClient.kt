package br.arthur.rainha.dpc

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.DigestInputStream
import java.security.MessageDigest

/** An HTTP answer from the server that is not 2xx. 4xx answers are final; 5xx and network errors are retried. */
class ServerException(val code: Int, message: String) : IOException(message)

/**
 * Talks to the management server over HTTPS. Redirects are not followed, so the bearer token never leaves the
 * configured host. Plain HTTP is refused except in debug builds.
 */
class ServerClient(baseUrl: String, private val deviceToken: String?) {
    private val base = baseUrl.trim().trimEnd('/')

    init {
        val secure = base.startsWith("https://")
        require(secure || (BuildConfig.DEBUG && base.startsWith("http://"))) {
            "A URL do servidor precisa usar HTTPS."
        }
    }

    fun postJson(path: String, body: JSONObject): JSONObject {
        val connection = open(path, "POST", connectTimeout = 15_000, readTimeout = 60_000)
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        try {
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            val text = readText(connection, code)
            if (code !in 200..299) throw ServerException(code, errorMessage(text, code))
            return JSONObject(text)
        } finally {
            connection.disconnect()
        }
    }

    /**
     * Downloads [path] into [target] and verifies the SHA-256 and size before returning.
     * A mismatch deletes the file and throws, so a tampered or truncated APK is never installed.
     */
    fun downloadVerified(path: String, target: File, expectedSha256: String, expectedSize: Long) {
        val connection = open(path, "GET", connectTimeout = 15_000, readTimeout = 120_000)
        try {
            val code = connection.responseCode
            if (code !in 200..299) throw ServerException(code, errorMessage(readText(connection, code), code))
            val digest = MessageDigest.getInstance("SHA-256")
            var written = 0L
            DigestInputStream(connection.inputStream, digest).use { input ->
                FileOutputStream(target).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        written += read
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (written != expectedSize || !actual.equals(expectedSha256, ignoreCase = true)) {
                target.delete()
                throw IOException("O APK baixado não confere com o checksum esperado.")
            }
        } finally {
            connection.disconnect()
        }
    }

    private fun open(path: String, method: String, connectTimeout: Int, readTimeout: Int): HttpURLConnection {
        val connection = URL(base + path).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = connectTimeout
        connection.readTimeout = readTimeout
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("User-Agent", "RainhaDPC/${BuildConfig.VERSION_NAME}")
        deviceToken?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
        return connection
    }

    private fun readText(connection: HttpURLConnection, code: Int): String {
        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
        return stream?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
    }

    private fun errorMessage(text: String, code: Int): String =
        runCatching { JSONObject(text).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: "Servidor respondeu HTTP $code"
}
