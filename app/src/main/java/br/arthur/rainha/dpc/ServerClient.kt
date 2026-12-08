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
 * Talks to the management server over HTTPS. The bearer token is only ever sent to the configured server host:
 * API calls do not follow redirects, and APK downloads follow them by hand without forwarding the token to any other
 * host. Plain HTTP is refused except in debug builds.
 */
class ServerClient(baseUrl: String, private val deviceToken: String?) {
    private val base = baseUrl.trim().trimEnd('/')
    private val baseUrlParsed: URL by lazy { URL(base) }

    init {
        val secure = base.startsWith("https://")
        require(secure || (BuildConfig.DEBUG && base.startsWith("http://"))) {
            "A URL do servidor precisa usar HTTPS."
        }
    }

    fun postJson(path: String, body: JSONObject): JSONObject {
        val connection = open(URL(base + path), "POST", connectTimeout = 15_000, readTimeout = 60_000, authorize = true)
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
     * Downloads [location] into [target] and verifies the SHA-256 and size before returning. [location] is either a
     * path on the management server (`/api/v1/apks/<sha256>`, which may redirect to where the file is stored) or an
     * absolute https URL. A mismatch deletes the file and throws, so a tampered or truncated APK is never installed,
     * whichever host served it.
     */
    fun downloadVerified(location: String, target: File, expectedSha256: String, expectedSize: Long) {
        val connection = openDownload(location, readTimeout = 120_000)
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

    /**
     * Opens [location] for download, following up to [MAX_REDIRECTS] redirects by hand. Every hop must be https
     * (http only in debug builds), and the bearer token is sent only to the management server's own host.
     */
    private fun openDownload(location: String, readTimeout: Int): HttpURLConnection {
        var url = if (location.startsWith("https://")) URL(location) else URL(base + location)
        var hops = 0
        while (true) {
            val sameHost = url.protocol == baseUrlParsed.protocol && url.host.equals(baseUrlParsed.host, ignoreCase = true) &&
                url.port == baseUrlParsed.port
            val connection = open(url, "GET", connectTimeout = 15_000, readTimeout = readTimeout, authorize = sameHost)
            if (connection.responseCode !in REDIRECT_CODES) return connection
            val next = connection.getHeaderField("Location")
            connection.disconnect()
            if (next.isNullOrBlank()) throw IOException("O servidor redirecionou sem informar o destino.")
            if (++hops > MAX_REDIRECTS) throw IOException("Redirecionamentos demais ao baixar o APK.")
            url = URL(url, next)
            val secure = url.protocol == "https" || (BuildConfig.DEBUG && url.protocol == "http")
            if (!secure) throw IOException("Redirecionamento para uma URL sem HTTPS foi recusado.")
        }
    }

    private fun open(url: URL, method: String, connectTimeout: Int, readTimeout: Int, authorize: Boolean): HttpURLConnection {
        val connection = url.openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = connectTimeout
        connection.readTimeout = readTimeout
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        // Downloads may come from hosts (release storage, object stores) that do not expect a JSON Accept header.
        connection.setRequestProperty("Accept", if (method == "POST") "application/json" else "*/*")
        connection.setRequestProperty("User-Agent", "RainhaDPC/${BuildConfig.VERSION_NAME}")
        if (authorize) deviceToken?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
        return connection
    }

    private companion object {
        const val MAX_REDIRECTS = 5
        val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)
    }

    private fun readText(connection: HttpURLConnection, code: Int): String {
        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
        return stream?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
    }

    private fun errorMessage(text: String, code: Int): String =
        runCatching { JSONObject(text).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: "Servidor respondeu HTTP $code"
}
