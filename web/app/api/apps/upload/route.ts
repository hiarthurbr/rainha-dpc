import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { authAdmin } from '@/lib/auth';
import { BLOB_PREFIX } from '@/lib/apks';
import { config } from '@/lib/config';
import { HttpError, json, readJson, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Emite o token de envio direto (navegador -> Vercel Blob) para APKs. Só um administrador com sessão e token CSRF
 * recebe token. O aviso "upload concluído" que o Blob envia de volta não tem sessão, mas vem assinado e o
 * `handleUpload` o valida; ele não faz nada aqui (o registro no catálogo é feito por POST /api/apps).
 */
export const POST = route(async ({ req }) => {
  if (!config.blobEnabled) throw new HttpError(503, 'Vercel Blob não está configurado (BLOB_READ_WRITE_TOKEN)');
  const body = (await readJson(req)) as HandleUploadBody;
  const s = await store();
  if (body.type === 'blob.generate-client-token') await authAdmin(req, s, true);
  const result = await handleUpload({
    request: req,
    body,
    onBeforeGenerateToken: async (pathname) => {
      if (!pathname.startsWith(BLOB_PREFIX) || pathname.includes('..') || !/\.apk$/i.test(pathname)) {
        console.error('apps/upload: rejected pathname', pathname);
        throw new HttpError(400, `APK uploads must go to ${BLOB_PREFIX}*.apk`);
      }
      return {
        allowedContentTypes: ['application/vnd.android.package-archive', 'application/octet-stream'],
        maximumSizeInBytes: config.maxApkBytes,
        addRandomSuffix: true
      };
    },
    onUploadCompleted: async () => undefined
  });
  return json(result);
});
