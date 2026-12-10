import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyText } from '@/lib/signing';
import { Client, setupEnv, type TestEnv } from './harness';

// ---- Vercel Blob simulado (arquivos privados em memória) ---------------------------------------------------------
const blobFiles = new Map<string, Buffer>();
vi.mock('@vercel/blob', () => ({
  get: vi.fn(async (pathname: string) => {
    const data = blobFiles.get(pathname);
    if (!data) return null;
    return { statusCode: 200, stream: new Response(new Uint8Array(data)).body, blob: { size: data.length } };
  }),
  del: vi.fn(async (pathname: string) => {
    blobFiles.delete(pathname);
  })
}));
vi.mock('@vercel/blob/client', () => ({
  // Devolve o que o cliente espera e deixa o teste inspecionar as restrições passadas ao token.
  handleUpload: vi.fn(async ({ body, onBeforeGenerateToken }: any) => {
    if (body.type === 'blob.generate-client-token') {
      const options = await onBeforeGenerateToken(body.payload.pathname, null, false);
      return { type: 'blob.generate-client-token', clientToken: 'token-simulado', options };
    }
    return { type: 'blob.upload-completed', response: 'ok' };
  })
}));

const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
const RELEASE = {
  packageName: 'br.arthur.rainha.dpc',
  receiver: 'br.arthur.rainha.dpc.AdminReceiver',
  apkUrl: 'https://downloads.example.com/rainha-dpc.apk',
  signatureChecksum: 'A'.repeat(43),
  serverUrl: 'https://dpc.example.com'
};
const zipBytes = (text: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(text)]);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

let env: TestEnv;
let admin: Client;

beforeAll(async () => {
  env = await setupEnv({ BLOB_READ_WRITE_TOKEN: 'blob-token-de-teste' });
  admin = env.client;
});
afterAll(async () => env.close());

describe('primeiro acesso e sessão', () => {
  it('a API exige sessão', async () => {
    expect((await admin.call('GET', '/api/devices')).status).toBe(401);
    expect((await admin.call('GET', '/api/healthz')).status).toBe(200);
  });

  it('o primeiro administrador só é criado com o SETUP_TOKEN e a rota se fecha depois', async () => {
    const before = await admin.call('GET', '/api/setup');
    expect(before.data).toEqual({ needsSetup: true, setupEnabled: true });

    const wrong = await admin.call('POST', '/api/setup', { body: { setupToken: 'errado', ...ADMIN } });
    expect(wrong.status).toBe(401);
    const weak = await admin.call('POST', '/api/setup', { body: { setupToken: 'token-de-setup-de-teste', username: 'admin', password: 'curta' } });
    expect(weak.status).toBe(400);

    const created = await admin.call('POST', '/api/setup', { body: { setupToken: 'token-de-setup-de-teste', ...ADMIN } });
    expect(created.status).toBe(201);
    expect((await admin.call('GET', '/api/setup')).data.needsSetup).toBe(false);
    const again = await admin.call('POST', '/api/setup', { body: { setupToken: 'token-de-setup-de-teste', username: 'outro', password: 'outra senha bem longa' } });
    expect(again.status).toBe(409);
  });

  it('login recusa senha errada e emite cookie HttpOnly/SameSite=Strict (Secure em HTTPS)', async () => {
    const wrong = await admin.call('POST', '/api/auth/login', { body: { username: 'admin', password: 'nope' }, ip: '10.9.9.9' });
    expect(wrong.status).toBe(401);
    const ok = await admin.call('POST', '/api/auth/login', { body: ADMIN, https: true });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!;
    expect(cookie).toMatch(/dpc_session=.*HttpOnly/);
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Secure');
    admin.csrf = ok.data.csrfToken;
    expect(admin.csrf.length).toBeGreaterThan(20);
    expect((await admin.call('GET', '/api/auth/me')).data.username).toBe('admin');
  });

  it('requisições que alteram dados sem CSRF, ou de outra origem, são recusadas', async () => {
    const noCsrf = await admin.call('PUT', '/api/policy', { body: {}, headers: { 'x-csrf-token': 'x' } });
    expect(noCsrf.status).toBe(403);
    const foreign = await admin.call('PUT', '/api/policy', { body: {}, headers: { origin: 'https://evil.example', host: 'dpc.test' } });
    expect(foreign.status).toBe(403);
  });

  it('bloqueia o login depois de 5 falhas do mesmo usuário e IP', async () => {
    const attacker = new Client();
    for (let i = 0; i < 5; i += 1) {
      const r = await attacker.call('POST', '/api/auth/login', { body: { username: 'admin', password: `errada ${i}` }, ip: '203.0.113.7' });
      expect(r.status).toBe(401);
    }
    const blocked = await attacker.call('POST', '/api/auth/login', { body: ADMIN, ip: '203.0.113.7' });
    expect(blocked.status).toBe(429);
    const elsewhere = await new Client().call('POST', '/api/auth/login', { body: ADMIN, ip: '198.51.100.20' });
    expect(elsewhere.status).toBe(200);
  });
});

describe('política, perfis e release', () => {
  it('política global é validada, salva e lida de volta', async () => {
    const invalid = await admin.call('PUT', '/api/policy', { body: { allowedPackages: ['bad'] } });
    expect(invalid.status).toBe(400);
    expect(invalid.data.details.length).toBeGreaterThanOrEqual(1);
    const saved = await admin.call('PUT', '/api/policy', {
      body: {
        allowedPackages: ['com.android.chrome', 'de.mm20.launcher2'],
        chrome: { homepage: 'https://portal.example.com', blocklist: ['*'], allowlist: ['https://portal.example.com'] }
      }
    });
    expect(saved.status).toBe(200);
    expect(saved.data.updatedBy).toBe('admin');
    expect((await admin.call('GET', '/api/policy')).data.revision).toBe(saved.data.revision);
  });

  it('release do DPC: o QR só sai com release completo e leva servidor e token ao app', async () => {
    const early = await admin.call('POST', '/api/enrollments', { body: { label: 'Caixa 1' } });
    expect(early.status).toBe(409);
    expect(early.data.details).toEqual(['apkUrl', 'signatureChecksum']);
    expect((await admin.call('PUT', '/api/settings/dpc-release', { body: { ...RELEASE, apkUrl: 'http://x/a.apk' } })).status).toBe(400);
    expect((await admin.call('PUT', '/api/settings/dpc-release', { body: RELEASE })).status).toBe(200);
  });

  it('perfis: validação, nome único, cópia da política global', async () => {
    expect((await admin.call('POST', '/api/profiles', { body: { name: 'x' } })).status).toBe(400);
    expect((await admin.call('POST', '/api/profiles', { body: { name: 'Caixa', policy: { allowedPackages: ['bad'] } } })).status).toBe(400);
    const copy = await admin.call('POST', '/api/profiles', { body: { name: 'Cópia' } });
    const global = await admin.call('GET', '/api/policy');
    expect(copy.status).toBe(201);
    expect(copy.data.policy).toEqual(global.data.policy);
    const created = await admin.call('POST', '/api/profiles', {
      body: { name: 'Caixa', description: 'Frente de loja', policy: { allowedPackages: ['com.example.pos'] } }
    });
    expect(created.status).toBe(201);
    profileId = created.data.id;
    expect((await admin.call('POST', '/api/profiles', { body: { name: 'caixa' } })).status).toBe(409);
    expect((await admin.call('DELETE', `/api/profiles/${copy.data.id}`)).status).toBe(200);
  });
});

let profileId: string;
let enrollmentToken: string;
let deviceId: string;
let deviceToken: string;
let appliedRevision: string;

describe('enrollment e check-in de aparelhos', () => {
  it('QR de provisionamento tem o formato que o ProvisioningActivity lê', async () => {
    const created = await admin.call('POST', '/api/enrollments', { body: { label: 'Caixa 1', expiresInHours: 2 } });
    expect(created.status).toBe(201);
    expect(created.data.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const p = created.data.provisioning;
    expect(p['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME']).toBe('br.arthur.rainha.dpc/br.arthur.rainha.dpc.AdminReceiver');
    expect(p['android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM']).toBe(RELEASE.signatureChecksum);
    expect(p['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION']).toBe(RELEASE.apkUrl);
    expect(p['android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED']).toBe(true);
    const extras = p['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'];
    expect(extras).toEqual({ serverUrl: 'https://dpc.example.com', enrollmentToken: created.data.token });
    enrollmentToken = created.data.token;
    const list = await admin.call('GET', '/api/enrollments');
    expect(list.data.enrollments[0].status).toBe('active');
    expect(JSON.stringify(list.data)).not.toContain(enrollmentToken);
  });

  it('o aparelho se inscreve com o token de uso único e recebe a política assinada', async () => {
    const response = await admin.device('POST', '/api/v1/enroll', null, {
      body: { enrollmentToken, device: { model: 'Pixel Test', manufacturer: 'Acme', androidVersion: '15', sdkInt: 35 } }
    });
    expect(response.status).toBe(201);
    deviceId = response.data.deviceId;
    deviceToken = response.data.deviceToken;
    expect(response.data.checkinIntervalMinutes).toBe(15);
    expect(verifyText(env.publicKey, response.data.policy.payload, response.data.policy.signature)).toBe(true);
    const signed = JSON.parse(response.data.policy.payload);
    expect(signed.format).toBe('rainha-dpc.policy/v1');
    expect(signed.policy.allowedPackages).toEqual(['com.android.chrome', 'de.mm20.launcher2']);
    const reuse = await admin.device('POST', '/api/v1/enroll', null, { body: { enrollmentToken, device: { model: 'Other' } } });
    expect(reuse.status).toBe(403);
    expect(reuse.data.error).toMatch(/used/);
  });

  it('check-in sem token válido é recusado', async () => {
    expect((await admin.device('POST', '/api/v1/checkin', 'curto', { body: {} })).status).toBe(401);
    expect((await admin.device('POST', '/api/v1/checkin', null, { body: {} })).status).toBe(401);
  });

  it('check-in guarda o status, só devolve a política quando mudou e entrega comandos', async () => {
    const first = await admin.device('POST', '/api/v1/checkin', deviceToken, {
      body: { status: { policySource: 'remote', kioskActive: true, lastError: 'x'.repeat(900), batteryPercent: 88 }, installedPackages: ['com.android.chrome', 'bad name'] }
    });
    expect(first.status).toBe(200);
    expect(first.data.policy).not.toBeNull();
    appliedRevision = first.data.revision;
    const detail = await admin.call('GET', `/api/devices/${deviceId}`);
    expect(detail.data.status.lastError).toHaveLength(500);
    expect(detail.data.installedPackages).toEqual(['com.android.chrome']);

    const synced = await admin.device('POST', '/api/v1/checkin', deviceToken, { body: { appliedRevision, status: { policySource: 'remote', batteryPercent: 88 } } });
    expect(synced.data.policy).toBeNull();
    expect(synced.data.commands).toEqual([]);
    // descartar alterações locais no aparelho: pede a mesma revisão de novo
    const forced = await admin.device('POST', '/api/v1/checkin', deviceToken, { body: { appliedRevision, forcePolicy: true, status: { policySource: 'remote' } } });
    expect(forced.data.policy).not.toBeNull();
    expect(forced.data.revision).toBe(appliedRevision);
    const after = await admin.call('GET', `/api/devices/${deviceId}`);
    expect(after.data.inSync).toBe(true);
    expect(after.data.online).toBe(true);
  });

  it('override de um aparelho muda só aquele aparelho e é validado', async () => {
    expect((await admin.call('PUT', `/api/devices/${deviceId}/override`, { body: { checkinIntervalMinutes: 2 } })).status).toBe(400);
    const set = await admin.call('PUT', `/api/devices/${deviceId}/override`, {
      body: { allowedPackages: ['com.android.chrome', 'com.example.pos'], kioskMode: null }
    });
    expect(set.status).toBe(200);
    expect(set.data.hasOverride).toBe(true);
    expect(set.data.inSync).toBe(false);
    const checkin = await admin.device('POST', '/api/v1/checkin', deviceToken, { body: { status: {} } });
    const signed = JSON.parse(checkin.data.policy.payload);
    expect(signed.policy.allowedPackages).toEqual(['com.android.chrome', 'com.example.pos']);
    expect(signed.policy.kioskMode).toBe(true);
    await admin.call('PUT', `/api/devices/${deviceId}/override`, { body: {} });
  });
});

describe('perfis atribuídos a aparelhos', () => {
  let profiledId: string;
  let profiledToken: string;

  it('um enrollment ligado a um perfil dá ao aparelho a política desse perfil', async () => {
    expect((await admin.call('POST', '/api/enrollments', { body: { label: 'x', profileId: 'nao-existe' } })).status).toBe(404);
    const created = await admin.call('POST', '/api/enrollments', { body: { label: 'Caixa 2', profileId } });
    expect(created.status).toBe(201);
    expect((await admin.call('GET', '/api/enrollments')).data.enrollments.find((e: any) => e.id === created.data.enrollment.id).profileName).toBe('Caixa');
    const enrolled = await admin.device('POST', '/api/v1/enroll', null, { body: { enrollmentToken: created.data.token, device: { model: 'Pixel Perfil', manufacturer: 'Acme' } } });
    expect(enrolled.status).toBe(201);
    profiledId = enrolled.data.deviceId;
    profiledToken = enrolled.data.deviceToken;
    expect(JSON.parse(enrolled.data.policy.payload).policy.allowedPackages).toEqual(['com.example.pos']);
    expect(verifyText(env.publicKey, enrolled.data.policy.payload, enrolled.data.policy.signature)).toBe(true);
    expect((await admin.call('GET', `/api/devices/${profiledId}`)).data.profileName).toBe('Caixa');
  });

  it('editar o perfil reenvia a política só aos aparelhos dele; a política global não os alcança', async () => {
    const first = await admin.device('POST', '/api/v1/checkin', profiledToken, { body: { status: {} } });
    const applied = first.data.revision;
    const globalBefore = (await admin.call('GET', '/api/policy')).data;
    await admin.call('PUT', '/api/policy', { body: { ...globalBefore.policy, allowedPackages: ['com.android.chrome', 'com.example.other'] } });
    const untouched = await admin.device('POST', '/api/v1/checkin', profiledToken, { body: { status: {}, appliedRevision: applied } });
    expect(untouched.data.policy).toBeNull();
    await admin.call('PUT', '/api/policy', { body: globalBefore.policy });

    const current = (await admin.call('GET', `/api/profiles/${profileId}`)).data;
    const updated = await admin.call('PUT', `/api/profiles/${profileId}`, {
      body: { name: current.name, description: current.description, policy: { ...current.policy, allowedPackages: ['com.example.pos', 'com.example.scanner'] } }
    });
    expect(updated.status).toBe(200);
    expect(updated.data.deviceCount).toBe(1);
    const resent = await admin.device('POST', '/api/v1/checkin', profiledToken, { body: { status: {}, appliedRevision: applied } });
    expect(JSON.parse(resent.data.policy.payload).policy.allowedPackages).toEqual(['com.example.pos', 'com.example.scanner']);
  });

  it('um aparelho muda entre perfil e política global', async () => {
    const moved = await admin.call('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId } });
    expect(moved.data.profileName).toBe('Caixa');
    expect((await admin.call('GET', `/api/devices/${deviceId}`)).data.effectivePolicy.allowedPackages).toEqual(['com.example.pos', 'com.example.scanner']);
    expect((await admin.call('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId: null } })).data.profileId).toBeNull();
    expect((await admin.call('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId: 'nope' } })).status).toBe(404);
  });

  it('perfil em uso não pode ser excluído; ao excluir, enrollments pendentes são revogados', async () => {
    const inUse = await admin.call('DELETE', `/api/profiles/${profileId}`);
    expect(inUse.status).toBe(409);
    const name = (await admin.call('GET', `/api/devices/${profiledId}`)).data.name;
    expect(inUse.data.details).toEqual([name]);
    const pending = await admin.call('POST', '/api/enrollments', { body: { label: 'Pendente', profileId } });
    await admin.call('PUT', `/api/devices/${profiledId}/profile`, { body: { profileId: null } });
    expect((await admin.call('DELETE', `/api/profiles/${profileId}`)).status).toBe(200);
    const entry = (await admin.call('GET', '/api/enrollments')).data.enrollments.find((e: any) => e.id === pending.data.enrollment.id);
    expect(entry.status).toBe('revoked');
    expect(entry.profileId).toBeNull();
    await admin.call('DELETE', `/api/devices/${profiledId}`);
  });
});

describe('catálogo de APKs e comandos', () => {
  const blobApk = zipBytes('apk guardado no blob');
  const externalApk = zipBytes('apk em url externa');
  let blobAppId: string;
  let externalAppId: string;

  it('emite token de envio ao Blob só para administradores e só para apks/*.apk', async () => {
    const anonymous = await new Client().call('POST', '/api/apps/upload', { body: { type: 'blob.generate-client-token', payload: { pathname: 'apks/x.apk' } } });
    expect(anonymous.status).toBe(401);
    const ok = await admin.call('POST', '/api/apps/upload', { body: { type: 'blob.generate-client-token', payload: { pathname: 'apks/pos.apk' } } });
    expect(ok.status).toBe(200);
    expect(ok.data.options.addRandomSuffix).toBe(true);
    expect(ok.data.options.maximumSizeInBytes).toBeGreaterThan(0);
    expect((await admin.call('POST', '/api/apps/upload', { body: { type: 'blob.generate-client-token', payload: { pathname: '../segredo.txt' } } })).status).toBe(400);
    // O aviso "upload concluído" do Blob não tem sessão e é aceito (a assinatura é validada pelo SDK).
    expect((await new Client().call('POST', '/api/apps/upload', { body: { type: 'blob.upload-completed', payload: {} } })).status).toBe(200);
  });

  it('registra um APK enviado ao Blob calculando o SHA-256 no servidor', async () => {
    blobFiles.set('apks/pos-abc123.apk', blobApk);
    const notApk = await admin.call('POST', '/api/apps', { body: { source: 'blob', pathname: 'apks/vazio.apk', packageName: 'com.example.pos' } });
    expect(notApk.status).toBe(404);
    blobFiles.set('apks/texto.apk', Buffer.from('isto não é um zip'));
    const bad = await admin.call('POST', '/api/apps', { body: { source: 'blob', pathname: 'apks/texto.apk', packageName: 'com.example.pos' } });
    expect(bad.status).toBe(400);
    expect(blobFiles.has('apks/texto.apk')).toBe(false); // arquivo recusado é apagado do Blob
    expect((await admin.call('POST', '/api/apps', { body: { source: 'blob', pathname: 'outra-pasta/x.apk', packageName: 'com.example.pos' } })).status).toBe(400);

    const created = await admin.call('POST', '/api/apps', {
      body: { source: 'blob', pathname: 'apks/pos-abc123.apk', packageName: 'com.example.pos', label: 'POS', versionName: '1.2.0', versionCode: 12 }
    });
    expect(created.status).toBe(201);
    expect(created.data.sha256).toBe(sha256(blobApk));
    expect(created.data.size).toBe(blobApk.length);
    expect(created.data.storage).toBe('blob');
    blobAppId = created.data.id;
  });

  it('registra um APK de URL externa, que precisa ser https e pública', async () => {
    for (const url of ['http://exemplo.com/a.apk', 'https://localhost/a.apk', 'https://10.0.0.5/a.apk', 'https://[::1]/a.apk']) {
      expect((await admin.call('POST', '/api/apps', { body: { source: 'external', url, packageName: 'com.example.ext' } })).status).toBe(400);
    }
    vi.stubGlobal('fetch', vi.fn(async () => {
      const response = new Response(externalApk, { status: 200 });
      Object.defineProperty(response, 'url', { value: 'https://cdn.example.com/ext.apk' });
      return response;
    }));
    const created = await admin.call('POST', '/api/apps', { body: { source: 'external', url: 'https://cdn.example.com/ext.apk', packageName: 'com.example.ext', label: 'Externo' } });
    vi.unstubAllGlobals();
    expect(created.status).toBe(201);
    expect(created.data.sha256).toBe(sha256(externalApk));
    externalAppId = created.data.id;
    const list = await admin.call('GET', '/api/apps');
    expect(list.data.apps).toHaveLength(2);
    expect(list.data.blobEnabled).toBe(true);
  });

  it('o aparelho baixa pelo servidor: Blob em streaming, URL externa por redirecionamento', async () => {
    const queued = await admin.call('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'install_app', payload: { appId: blobAppId } } });
    expect(queued.status).toBe(201);
    expect(queued.data.payload).toMatchObject({ sha256: sha256(blobApk), size: blobApk.length, url: `/api/v1/apks/${sha256(blobApk)}`, packageName: 'com.example.pos' });

    const anonymous = await admin.device('GET', `/api/v1/apks/${sha256(blobApk)}`, null);
    expect(anonymous.status).toBe(401);
    const download = await admin.device('GET', `/api/v1/apks/${sha256(blobApk)}`, deviceToken);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.response.arrayBuffer()).equals(blobApk)).toBe(true);

    const redirect = await admin.device('GET', `/api/v1/apks/${sha256(externalApk)}`, deviceToken);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe('https://cdn.example.com/ext.apk');
    expect((await admin.device('GET', `/api/v1/apks/${'0'.repeat(64)}`, deviceToken)).status).toBe(404);
    expect((await admin.device('GET', '/api/v1/apks/nao-e-hash', deviceToken)).status).toBe(404);
  });

  it('apps escolhidos no enrollment viram comandos de instalação no primeiro check-in do aparelho', async () => {
    expect((await admin.call('POST', '/api/enrollments', { body: { label: 'x', installAppIds: ['nao-existe'] } })).status).toBe(404);
    expect((await admin.call('POST', '/api/enrollments', { body: { label: 'x', installAppIds: 'blob' } })).status).toBe(400);
    const created = await admin.call('POST', '/api/enrollments', { body: { label: 'Com apps', installAppIds: [blobAppId, externalAppId, blobAppId] } });
    expect(created.status).toBe(201);
    expect(created.data.enrollment.installAppIds).toEqual([blobAppId, externalAppId]);
    const listed = (await admin.call('GET', '/api/enrollments')).data.enrollments.find((e: any) => e.id === created.data.enrollment.id);
    expect(listed.installAppIds).toEqual([blobAppId, externalAppId]);

    const enrolled = await admin.device('POST', '/api/v1/enroll', null, { body: { enrollmentToken: created.data.token, device: { model: 'Com apps' } } });
    expect(enrolled.status).toBe(201);
    const first = await admin.device('POST', '/api/v1/checkin', enrolled.data.deviceToken, { body: { status: {} } });
    expect(first.data.commands.map((c: any) => c.type)).toEqual(['install_app', 'install_app']);
    expect(first.data.commands.map((c: any) => c.payload.packageName).sort()).toEqual(['com.example.ext', 'com.example.pos']);
    expect(first.data.commands[0].payload.url).toMatch(/^\/api\/v1\/apks\/[0-9a-f]{64}$/);
    await admin.call('DELETE', `/api/devices/${enrolled.data.deviceId}`);
  });

  it('versões do catálogo: nova versão, atualização em aparelhos que têm o app e rollback', async () => {
    // Mesmo pacote e mesmo código de versão não podem se repetir.
    const dup = await admin.call('POST', '/api/apps', { body: { source: 'external', url: 'https://cdn.example.com/dup.apk', packageName: 'com.example.pos', versionCode: 12 } });
    expect(dup.status).toBe(409);

    // A versão 12 (blob) continua no catálogo; a 13 entra ao lado dela.
    vi.stubGlobal('fetch', vi.fn(async () => {
      const response = new Response(externalApk, { status: 200 });
      Object.defineProperty(response, 'url', { value: 'https://cdn.example.com/pos-13.apk' });
      return response;
    }));
    const v13 = await admin.call('POST', '/api/apps', {
      body: { source: 'external', url: 'https://cdn.example.com/pos-13.apk', packageName: 'com.example.pos', label: 'POS', versionName: '1.3.0', versionCode: 13 }
    });
    vi.unstubAllGlobals();
    expect(v13.status).toBe(201);
    const listed = await admin.call('GET', '/api/apps');
    expect(listed.data.apps.filter((a: any) => a.packageName === 'com.example.pos').map((a: any) => a.versionCode).sort()).toEqual([12, 13]);

    // Um aparelho novo informa que está na versão 12.
    const created = await admin.call('POST', '/api/enrollments', { body: { label: 'Versões' } });
    const enrolled = await admin.device('POST', '/api/v1/enroll', null, { body: { enrollmentToken: created.data.token, device: { model: 'Versões' } } });
    const token = enrolled.data.deviceToken as string;
    const target = enrolled.data.deviceId as string;
    const report = (code: number | null) =>
      admin.device('POST', '/api/v1/checkin', token, {
        body: { status: {}, installedPackages: ['com.example.pos'], installedVersions: code === null ? {} : { 'com.example.pos': code, 'bad name': 1, 'com.example.x': 'x' } }
      });
    await report(12);
    const apps = await admin.call('GET', '/api/apps');
    expect(apps.data.installs['com.example.pos']).toContainEqual({ deviceId: target, versionCode: 12 });
    expect(apps.data.devices.some((d: any) => d.id === target)).toBe(true);
    expect((await admin.call('GET', `/api/devices/${target}`)).data.installedVersions).toEqual({ 'com.example.pos': 12 });

    // Atualizar para a 13: um comando, sem downgrade; repetir não duplica.
    const update = await admin.call('POST', `/api/apps/${v13.data.id}/deploy`, { body: { deviceIds: [target] } });
    expect(update.status).toBe(201);
    expect(update.data).toMatchObject({ queued: 1, rollbacks: 0 });
    const again = await admin.call('POST', `/api/apps/${v13.data.id}/deploy`, { body: { deviceIds: [target] } });
    expect(again.data.queued).toBe(0);
    expect(again.data.skipped[0].reason).toMatch(/pendente/);
    const delivered = await report(12);
    expect(delivered.data.commands).toHaveLength(1);
    expect(delivered.data.commands[0].payload).toMatchObject({ versionCode: 13, downgrade: false, packageName: 'com.example.pos' });
    await admin.device('POST', '/api/v1/checkin', token, {
      body: { status: {}, installedVersions: { 'com.example.pos': 13 }, commandResults: [{ id: delivered.data.commands[0].id, succeeded: true, message: 'ok' }] }
    });

    // Já na 13: nada a fazer. Rollback para a 12 exige confirmação e manda downgrade.
    expect((await admin.call('POST', `/api/apps/${v13.data.id}/deploy`, { body: { deviceIds: [target] } })).data.skipped[0].reason).toMatch(/já está/);
    const refused = await admin.call('POST', `/api/apps/${blobAppId}/deploy`, { body: { deviceIds: [target] } });
    expect(refused.status).toBe(409);
    const rollback = await admin.call('POST', `/api/apps/${blobAppId}/deploy`, { body: { deviceIds: [target], allowDowngrade: true } });
    expect(rollback.data).toMatchObject({ queued: 1, rollbacks: 1 });
    const back = await admin.device('POST', '/api/v1/checkin', token, { body: { status: {}, installedVersions: { 'com.example.pos': 13 } } });
    expect(back.data.commands[0].payload).toMatchObject({ versionCode: 12, downgrade: true });

    expect((await admin.call('POST', `/api/apps/${blobAppId}/deploy`, { body: { deviceIds: [] } })).status).toBe(400);
    expect((await admin.call('POST', '/api/apps/nao-existe/deploy', { body: { deviceIds: [target] } })).status).toBe(404);

    // Limpeza para não atrapalhar os próximos testes.
    await admin.call('DELETE', `/api/apps/${v13.data.id}`);
    await admin.call('DELETE', `/api/devices/${target}`);
  });

  it('o comando é entregue uma vez e o resultado volta no check-in seguinte', async () => {
    const delivered = await admin.device('POST', '/api/v1/checkin', deviceToken, { body: { status: {} } });
    expect(delivered.data.commands).toHaveLength(1);
    const command = delivered.data.commands[0];
    expect(command.type).toBe('install_app');
    expect((await admin.device('POST', '/api/v1/checkin', deviceToken, { body: { status: {} } })).data.commands).toHaveLength(0);
    // formato exato que o CommandExecutor/LocalState do app envia
    await admin.device('POST', '/api/v1/checkin', deviceToken, {
      body: { status: {}, commandResults: [{ id: command.id, succeeded: true, message: 'installed com.example.pos' }] }
    });
    const history = await admin.call('GET', `/api/devices/${deviceId}/commands`);
    expect(history.data.commands[0].status).toBe('succeeded');
    expect(history.data.commands[0].resultMessage).toBe('installed com.example.pos');
  });

  it('comandos desconhecidos e alvos inválidos são recusados', async () => {
    expect((await admin.call('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'format_device' } })).status).toBe(400);
    expect((await admin.call('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'uninstall_app', payload: { packageName: '../x' } } })).status).toBe(400);
    expect((await admin.call('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'install_app', payload: { appId: 'nope' } } })).status).toBe(404);
  });

  it('excluir do catálogo remove o arquivo do Blob', async () => {
    expect((await admin.call('DELETE', `/api/apps/${blobAppId}`)).status).toBe(200);
    expect(blobFiles.has('apks/pos-abc123.apk')).toBe(false);
    expect((await admin.call('DELETE', `/api/apps/${externalAppId}`)).status).toBe(200);
    expect((await admin.call('DELETE', `/api/apps/${externalAppId}`)).status).toBe(404);
  });
});

describe('atualização automática do DPC', () => {
  const REPO = 'hiarthurbr/rainha-dpc';
  const apkSha = 'ab'.repeat(32);
  const releaseJson = (code: number, overrides: Record<string, unknown> = {}) => ({
    tag_name: `build-${code}-1`,
    draft: false,
    prerelease: false,
    body: `## Rainha DPC\n\n<!-- rainha-dpc-update ${JSON.stringify({ versionCode: code, versionName: `0.2.${code}`, sha256: apkSha, size: 4321 })} -->\n`,
    assets: [
      { name: 'app-release.apk', size: 4321, browser_download_url: `https://github.com/${REPO}/releases/download/build-${code}-1/app-release.apk` }
    ],
    ...overrides
  });
  let releases: any[] = [releaseJson(50)];
  let githubStatus = 200;
  let githubCalls = 0;

  beforeAll(async () => {
    const { resetUpdateCache } = await import('@/lib/appupdate');
    resetUpdateCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        githubCalls++;
        expect(url).toBe(`https://api.github.com/repos/${REPO}/releases?per_page=20`);
        return githubStatus === 200 ? Response.json(releases) : new Response('{}', { status: githubStatus });
      })
    );
  });
  afterAll(() => vi.unstubAllGlobals());

  const checkin = (versionCode?: number) =>
    admin.device('POST', '/api/v1/checkin', deviceToken, { body: { status: versionCode === undefined ? {} : { appVersion: '0.2.0', appVersionCode: versionCode } } });

  it('oferece a release mais nova só a quem informa uma versão menor', async () => {
    const outdated = await checkin(2);
    expect(outdated.data.appUpdate).toEqual({
      versionCode: 50,
      versionName: '0.2.50',
      sha256: apkSha,
      size: 4321,
      url: '/api/v1/app-update/50'
    });
    expect((await checkin(50)).data.appUpdate).toBeNull();
    expect((await checkin(51)).data.appUpdate).toBeNull();
    // O código da versão aparece no painel.
    expect((await admin.call('GET', `/api/devices/${deviceId}`)).data.status.appVersionCode).toBe(51);
    // App antigo, que não informa a versão, não recebe oferta que não saberia usar.
    expect((await checkin()).data.appUpdate).toBeNull();
    // O GitHub é consultado uma vez e a resposta fica em cache.
    expect(githubCalls).toBe(1);
  });

  it('download autenticado redireciona para o asset da release e recusa versões que não são a mais nova', async () => {
    expect((await admin.device('GET', '/api/v1/app-update/50', null)).status).toBe(401);
    const ok = await admin.device('GET', '/api/v1/app-update/50', deviceToken);
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')).toBe(`https://github.com/${REPO}/releases/download/build-50-1/app-release.apk`);
    expect((await admin.device('GET', '/api/v1/app-update/49', deviceToken)).status).toBe(404);
    expect((await admin.device('GET', '/api/v1/app-update/abc', deviceToken)).status).toBe(404);
  });

  it('a política autoUpdateApp=false suspende a oferta (e o padrão é ligado)', async () => {
    expect((await admin.call('GET', '/api/policy')).data.policy.autoUpdateApp).toBe(true);
    expect((await admin.call('PUT', `/api/devices/${deviceId}/override`, { body: { autoUpdateApp: false } })).status).toBe(200);
    expect((await checkin(2)).data.appUpdate).toBeNull();
    expect((await admin.call('PUT', `/api/devices/${deviceId}/override`, { body: {} })).status).toBe(200);
    expect((await checkin(2)).data.appUpdate).not.toBeNull();
  });

  it('release inválida, pré-lançamento ou GitHub fora do ar não geram oferta', async () => {
    const { resetUpdateCache, parseRelease } = await import('@/lib/appupdate');
    const bad: any[] = [
      releaseJson(60, { prerelease: true }),
      releaseJson(60, { draft: true }),
      releaseJson(60, { body: 'sem metadados' }),
      releaseJson(60, { body: '<!-- rainha-dpc-update {"versionCode":60,"sha256":"zz","size":1} -->' }),
      releaseJson(60, { assets: [] }),
      releaseJson(60, { assets: [{ name: 'app-release.apk', size: 4321, browser_download_url: 'https://evil.example.com/app-release.apk' }] }),
      releaseJson(60, { assets: [{ name: 'app-release.apk', size: 1, browser_download_url: `https://github.com/${REPO}/releases/download/x/app-release.apk` }] })
    ];
    for (const item of bad) expect(parseRelease(item, REPO)).toBeNull();
    expect(parseRelease(releaseJson(60), REPO)?.versionCode).toBe(60);

    resetUpdateCache();
    githubStatus = 500;
    expect((await checkin(2)).data.appUpdate).toBeNull();
    // Em falha o cache curto evita martelar o GitHub; depois de recuperado, a oferta volta.
    githubStatus = 200;
    resetUpdateCache();
    expect((await checkin(2)).data.appUpdate?.versionCode).toBe(50);

    // Vale o maior versionCode, mesmo que uma release mais velha tenha sido publicada por último; rascunhos e
    // pré-lançamentos (builds de outras branches) nunca são oferecidos.
    releases = [releaseJson(51), releaseJson(70, { prerelease: true }), releaseJson(49)];
    resetUpdateCache();
    expect((await checkin(50)).data.appUpdate?.versionCode).toBe(51);
  });

  it('DPC_UPDATE_REPO=off desliga o recurso sem consultar o GitHub', async () => {
    const { resetUpdateCache } = await import('@/lib/appupdate');
    process.env.DPC_UPDATE_REPO = 'off';
    resetUpdateCache();
    const before = githubCalls;
    expect((await checkin(2)).data.appUpdate).toBeNull();
    expect(githubCalls).toBe(before);
    delete process.env.DPC_UPDATE_REPO;
    resetUpdateCache();
  });
});

describe('painel e auditoria', () => {
  it('resumo da frota', async () => {
    const summary = await admin.call('GET', '/api/summary');
    expect(summary.status).toBe(200);
    expect(summary.data.devices).toBe(1);
    expect(summary.data.online).toBe(1);
    expect(summary.data.profiles).toBe(0);
    expect(summary.data.recentDevices).toHaveLength(1);
    expect(summary.data.recentActivity.length).toBeGreaterThan(0);
  });

  it('aposentar um aparelho revoga o token', async () => {
    expect((await admin.call('DELETE', `/api/devices/${deviceId}`)).status).toBe(200);
    expect((await admin.device('POST', '/api/v1/checkin', deviceToken, { body: {} })).status).toBe(401);
  });

  it('a auditoria registra as ações administrativas', async () => {
    const actions = (await admin.call('GET', '/api/audit')).data.entries.map((entry: any) => entry.action);
    for (const expected of ['admin.create', 'login', 'policy.update', 'profile.create', 'device.enroll', 'app.register', 'device.retire']) {
      expect(actions).toContain(expected);
    }
  });

  it('logout invalida a sessão', async () => {
    expect((await admin.call('POST', '/api/auth/logout')).status).toBe(200);
    expect((await admin.call('GET', '/api/auth/me')).status).toBe(401);
  });
});
