import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

/**
 * Espelho de app/src/main/java/br/arthur/rainha/dpc/PolicySignature.kt, escrito com as mesmas classes do JCA
 * que o Android usa (KeyFactory "EC" + X509EncodedKeySpec, Signature "SHA256withECDSA", payload em UTF-8).
 * O decodificador MIME de Base64 aceita o mesmo que android.util.Base64.DEFAULT (inclusive quebras de linha).
 *
 * Uso: java PolicyVerify.java <arquivo-chave-base64> <arquivo-payload> <arquivo-assinatura-base64>
 * Imprime "true" ou "false".
 */
public class PolicyVerify {
    public static void main(String[] args) throws Exception {
        String keyBase64 = Files.readString(Path.of(args[0]), StandardCharsets.UTF_8);
        String payload = Files.readString(Path.of(args[1]), StandardCharsets.UTF_8);
        String signatureBase64 = Files.readString(Path.of(args[2]), StandardCharsets.UTF_8);
        boolean ok;
        try {
            var publicKey = KeyFactory.getInstance("EC")
                .generatePublic(new X509EncodedKeySpec(Base64.getMimeDecoder().decode(keyBase64)));
            var signature = Signature.getInstance("SHA256withECDSA");
            signature.initVerify(publicKey);
            signature.update(payload.getBytes(StandardCharsets.UTF_8));
            ok = signature.verify(Base64.getMimeDecoder().decode(signatureBase64));
        } catch (Exception e) {
            ok = false;
        }
        System.out.println(ok);
    }
}
