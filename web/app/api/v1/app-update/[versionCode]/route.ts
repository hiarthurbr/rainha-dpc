import { latestUpdate } from '@/lib/appupdate';
import { authDevice } from '@/lib/auth';
import { HttpError, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Download do APK do DPC (a release mais recente do GitHub), autenticado pelo token do dispositivo. Responde 302 para o
 * asset da release; o app segue o redirecionamento sem enviar o token ao GitHub e confere SHA-256 e tamanho anunciados
 * no check-in. Além disso, o Android só aceita instalar um APK assinado pela mesma chave do app já instalado.
 */
export const GET = route<{ versionCode: string }>(async ({ req, params }) => {
  const s = await store();
  await authDevice(req, s);
  const update = await latestUpdate();
  if (!update || String(update.versionCode) !== params.versionCode) throw new HttpError(404, 'update not found');
  return new Response(null, { status: 302, headers: { Location: update.downloadUrl, 'Cache-Control': 'no-store' } });
});
