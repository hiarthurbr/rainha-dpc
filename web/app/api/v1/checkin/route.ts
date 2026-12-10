import { latestUpdate, offerFor } from '@/lib/appupdate';
import { authDevice } from '@/lib/auth';
import { cleanText, json, readJson, route } from '@/lib/http';
import { isPlainObject } from '@/lib/policy';
import { loadPolicyContext, sanitizePackages, sanitizeStatus, sanitizeVersions, signedEnvelopeFor } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** Check-in periódico: recebe status e resultados de comandos; devolve política (se mudou) e novos comandos. */
export const POST = route(async ({ req }) => {
  const s = await store();
  const device = await authDevice(req, s);
  const body = await readJson(req);
  const results = Array.isArray(body.commandResults) ? body.commandResults.slice(0, 100) : [];
  for (const result of results) {
    if (!isPlainObject(result) || typeof result.id !== 'string') continue;
    await s.recordCommandResult(device.id, result.id.slice(0, 64), result.succeeded === true, cleanText(result.message, 500) ?? '');
  }
  const status = sanitizeStatus(body.status);
  await s.recordCheckin(device.id, {
    appliedRevision: cleanText(body.appliedRevision, 64),
    status,
    installedPackages: sanitizePackages(body.installedPackages),
    installedVersions: sanitizeVersions(body.installedVersions)
  });
  const fresh = (await s.getDevice(device.id))!;
  const { revision, envelope, policy } = signedEnvelopeFor(fresh, await loadPolicyContext(s));
  const commands = await s.commandsToDeliver(device.id);
  await s.markCommandsSent(commands.map((command) => command.id));
  // Atualização do próprio DPC: só é oferecida a quem informa a versão (apps antigos não sabem se atualizar) e
  // quando a política permite.
  const appUpdate = policy.autoUpdateApp ? offerFor(await latestUpdate(), (status.appVersionCode as number | undefined) ?? null) : null;
  return json({
    serverTime: new Date().toISOString(),
    checkinIntervalMinutes: policy.checkinIntervalMinutes,
    revision,
    appUpdate,
    // `forcePolicy`: o aparelho descartou as alterações locais e quer a política do servidor de novo, mesmo com a
    // mesma revisão (sem isto, um aparelho que já "aplicou" a revisão nunca a receberia outra vez).
    policy: fresh.appliedRevision === revision && body.forcePolicy !== true ? null : envelope,
    commands: commands.map((command) => ({ id: command.id, type: command.type, payload: command.payload }))
  });
});
