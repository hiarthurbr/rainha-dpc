import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { installPayloadFor } from '@/lib/service';
import { store, type Device } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Implanta uma versão do catálogo em aparelhos escolhidos: enfileira um `install_app` por aparelho. Serve para instalar,
 * atualizar e, com uma versão menor que a instalada, fazer rollback (o aparelho desinstala a versão atual antes).
 * Um rollback só é aceito com `allowDowngrade: true`, porque apaga os dados do app no aparelho.
 */
export const POST = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const body = await readJson(req);
  const app = await s.getApp(params.id);
  if (!app) throw new HttpError(404, 'app not found in the catalog');
  if (!Array.isArray(body.deviceIds) || body.deviceIds.length === 0 || body.deviceIds.length > 500) {
    throw new ValidationError(['deviceIds must list between 1 and 500 devices']);
  }
  const deviceIds = [...new Set<string>(body.deviceIds.map((id: unknown) => String(id)))];

  const targets: Array<{ device: Device; downgrade: boolean }> = [];
  const skipped: Array<{ deviceId: string; reason: string }> = [];
  for (const deviceId of deviceIds) {
    const device = await s.getDevice(deviceId);
    if (!device || device.retiredAt) {
      skipped.push({ deviceId, reason: 'dispositivo não encontrado ou aposentado' });
      continue;
    }
    const installed = device.installedVersions[app.packageName] ?? null;
    if (installed !== null && app.versionCode !== null && installed === app.versionCode) {
      skipped.push({ deviceId, reason: 'já está nesta versão' });
      continue;
    }
    if (await s.hasPendingInstall(device.id, app.id)) {
      skipped.push({ deviceId, reason: 'já há uma instalação desta versão pendente' });
      continue;
    }
    const downgrade = installed !== null && app.versionCode !== null && installed > app.versionCode;
    targets.push({ device, downgrade });
  }

  const downgrades = targets.filter((target) => target.downgrade);
  if (downgrades.length && body.allowDowngrade !== true) {
    throw new HttpError(409, `Rollback em ${downgrades.length} aparelho(s): o app atual é desinstalado antes e seus dados são apagados. Confirme para continuar.`);
  }

  await s.transaction(async (tx) => {
    for (const { device, downgrade } of targets) {
      const payload = await installPayloadFor(tx, app.id, { downgrade });
      await tx.createCommand({ deviceId: device.id, type: 'install_app', payload, createdBy: admin.username });
    }
    await tx.addAudit(admin.username, 'app.deploy', app.id, {
      packageName: app.packageName,
      versionCode: app.versionCode,
      devices: targets.length,
      rollbacks: downgrades.length
    });
  });
  return json({ queued: targets.length, rollbacks: downgrades.length, skipped }, 201);
});
