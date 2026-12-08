import { get } from '@vercel/blob';
import { authDevice } from '@/lib/auth';
import { config } from '@/lib/config';
import { SHA256_RE } from '@/lib/apks';
import { HttpError, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Download de APK do catálogo, autenticado pelo token do dispositivo.
 * - Arquivo no Vercel Blob (privado): o servidor o lê com o token do Blob e o repassa em streaming.
 * - URL externa: redireciona (302); o app Android segue o redirecionamento sem enviar o token a outro host.
 * O aparelho confere SHA-256 e tamanho antes de instalar, então o caminho de entrega não precisa ser confiável.
 */
export const GET = route<{ sha256: string }>(async ({ req, params }) => {
  const s = await store();
  await authDevice(req, s);
  const sha = params.sha256;
  const app = SHA256_RE.test(sha) ? await s.appBySha256(sha) : null;
  if (!app) throw new HttpError(404, 'APK not found');

  if (app.storage === 'external') {
    return new Response(null, { status: 302, headers: { Location: app.location, 'Cache-Control': 'no-store' } });
  }
  const blob = await get(app.location, { access: config.blobAccess, useCache: false });
  if (!blob || blob.statusCode !== 200) throw new HttpError(404, 'APK file not found in storage');
  return new Response(blob.stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(app.size),
      'Cache-Control': 'private, no-store'
    }
  });
});
