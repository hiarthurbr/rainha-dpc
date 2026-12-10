import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateSigningKeyPem, loadSigningKey, publicKeyBase64 } from '@/lib/signing';
import { DEFAULT_RELEASE } from '@/lib/service';
import { store } from '@/lib/store';
import { Client, setupEnv, type TestEnv } from './harness';

/**
 * Contrato entre este servidor e o app Android (app/src/main/java/br/arthur/rainha/dpc).
 * Os testes leem os fontes Kotlin e conferem as chaves JSON que o app envia e lê contra as respostas reais das
 * rotas. Se um lado renomear um campo, estes testes quebram antes de um aparelho quebrar em campo.
 */

const ROOT = resolve(__dirname, '../..');
const KOTLIN = join(ROOT, 'app/src/main/java/br/arthur/rainha/dpc');
const kotlin = (file: string) => readFileSync(join(KOTLIN, file), 'utf8');

/** Chaves lidas com `<receiver>.getX("chave")` / `optX("chave")` no código Kotlin. */
const keysReadFrom = (source: string, receiver: string) =>
  [...source.matchAll(new RegExp(`\\b${receiver}\\s*\\.\\s*(?:get|opt)\\w+\\(\\s*"([A-Za-z0-9]+)"`, 'g'))].map((m) => m[1]);
const keysPut = (source: string) => [...source.matchAll(/\.put\(\s*"([A-Za-z]+)"/g)].map((m) => m[1]);
const unique = (items: string[]) => [...new Set(items)].sort();

const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
const RELEASE = { ...DEFAULT_RELEASE, apkUrl: 'https://downloads.example.com/rainha-dpc.apk', signatureChecksum: 'A'.repeat(43), serverUrl: 'https://dpc.example.com' };

let env: TestEnv;
let admin: Client;
let tmp: string;

beforeAll(async () => {
  env = await setupEnv();
  admin = env.client;
  tmp = mkdtempSync(join(tmpdir(), 'dpc-contract-'));
  await admin.call('POST', '/api/setup', { body: { setupToken: 'token-de-setup-de-teste', ...ADMIN } });
  admin.csrf = (await admin.call('POST', '/api/auth/login', { body: ADMIN })).data.csrfToken;
  expect((await admin.call('PUT', '/api/settings/dpc-release', { body: RELEASE })).status).toBe(200);
});
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true });
  await env.close();
});

async function newEnrollment(label = 'Caixa') {
  const created = await admin.call('POST', '/api/enrollments', { body: { label } });
  expect(created.status).toBe(201);
  return created.data as { token: string; provisioning: Record<string, any> };
}

/** Corpo do enroll montado com as chaves que DeviceAgent.kt realmente envia. */
const enrollBody = (token: string) => ({
  enrollmentToken: token,
  device: { model: 'SM-A205', manufacturer: 'samsung', androidVersion: '12', sdkInt: 31 }
});

describe('provisionamento (QR) <-> ProvisioningActivity / manifesto', () => {
  it('o QR usa o pacote e o receiver que o app declara e as extras que a ProvisioningActivity lê', async () => {
    const { provisioning } = await newEnrollment();
    const gradle = readFileSync(join(ROOT, 'app/build.gradle.kts'), 'utf8');
    const applicationId = /applicationId\s*=\s*"([^"]+)"/.exec(gradle)?.[1];
    expect(applicationId).toBe(RELEASE.packageName);
    expect(RELEASE.receiver).toBe(`${applicationId}.AdminReceiver`);
    expect(readFileSync(join(KOTLIN, 'AdminReceiver.kt'), 'utf8')).toContain('class AdminReceiver');

    expect(provisioning['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME']).toBe(`${applicationId}/${RELEASE.receiver}`);
    expect(provisioning['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION']).toBe(RELEASE.apkUrl);
    expect(provisioning['android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM']).toBe(RELEASE.signatureChecksum);

    const extras = provisioning['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'];
    const readByApp = unique(keysReadFrom(kotlin('ProvisioningActivity.kt'), 'extras'));
    expect(readByApp).toEqual(['enrollmentToken', 'serverUrl']);
    for (const key of readByApp) expect(typeof extras[key]).toBe('string');
    expect(extras.serverUrl).toBe(RELEASE.serverUrl);
  });
});

describe('enroll resiliente (resposta perdida, falha ao assinar)', () => {
  const CLAIM = 'claim-do-aparelho-0123456789';
  const enroll = (token: string, claim?: string) =>
    new Client().call('POST', '/api/v1/enroll', { body: { ...enrollBody(token), ...(claim ? { enrollmentClaim: claim } : {}) }, auth: false });

  it('repetir o enroll com o mesmo claim devolve o mesmo aparelho com token novo', async () => {
    const { token } = await newEnrollment('Retry');
    const first = await enroll(token, CLAIM);
    expect(first.status).toBe(201);
    const again = await enroll(token, CLAIM);
    expect(again.status).toBe(200);
    expect(again.data.deviceId).toBe(first.data.deviceId);
    expect(again.data.deviceToken).not.toBe(first.data.deviceToken);
    const body = { appliedRevision: null, status: { policySource: 'server' }, installedPackages: [], commandResults: [] };
    expect((await env.client.device('POST', '/api/v1/checkin', first.data.deviceToken, { body })).status).toBe(401);
    expect((await env.client.device('POST', '/api/v1/checkin', again.data.deviceToken, { body })).status).toBe(200);
  });

  it('outro aparelho (claim diferente ou ausente) continua recebendo "used"', async () => {
    const { token } = await newEnrollment('Outro');
    expect((await enroll(token, CLAIM)).status).toBe(201);
    expect((await enroll(token, 'outro-claim-0123456789xx')).status).toBe(403);
    expect((await enroll(token)).status).toBe(403);
  });

  it('se a assinatura da política falhar, o token não é consumido', async () => {
    const { token } = await newEnrollment('Falha');
    const saved = process.env.POLICY_SIGNING_KEY;
    process.env.POLICY_SIGNING_KEY = '';
    expect((await enroll(token, CLAIM)).status).toBe(500);
    process.env.POLICY_SIGNING_KEY = saved;
    expect((await enroll(token, CLAIM)).status).toBe(201);
  });
});

describe('enroll e check-in <-> DeviceAgent.kt', () => {
  it('o app envia no enroll/check-in exatamente os campos que o servidor entende', async () => {
    const agent = kotlin('DeviceAgent.kt');
    expect(unique(keysPut(agent))).toEqual(
      unique([
        'enrollmentToken', 'enrollmentClaim', 'device', 'model', 'manufacturer', 'androidVersion', 'sdkInt',
        'appliedRevision', 'forcePolicy', 'status', 'installedPackages', 'installedVersions', 'commandResults',
        'policySource', 'localChanges', 'kioskActive', 'deviceOwner', 'appVersion', 'appVersionCode', 'batteryPercent', 'lastError'
      ])
    );

    const { token } = await newEnrollment();
    const enrolled = await new Client().call('POST', '/api/v1/enroll', { body: enrollBody(token), auth: false });
    expect(enrolled.status).toBe(201); // o app aceita qualquer 2xx
    const status = { policySource: 'server', localChanges: true, kioskActive: true, deviceOwner: true, appVersion: '1.0.0', batteryPercent: 64, lastError: 'falha de teste' };
    const checkin = await env.client.device('POST', '/api/v1/checkin', enrolled.data.deviceToken, {
      body: { appliedRevision: null, status, installedPackages: ['com.android.chrome'], commandResults: [] }
    });
    expect(checkin.status).toBe(200);

    // Tudo que o app informou aparece no painel.
    const detail = await admin.call('GET', `/api/devices/${enrolled.data.deviceId}`);
    expect(detail.data.status).toMatchObject(status);
    expect(detail.data.installedPackages).toEqual(['com.android.chrome']);
    expect(detail.data).toMatchObject({ manufacturer: 'samsung', model: 'SM-A205', androidVersion: '12', sdkInt: 31 });
  });

  it('as respostas trazem todas as chaves que o app lê', async () => {
    const agent = kotlin('DeviceAgent.kt');
    const { token } = await newEnrollment();
    const enrolled = await new Client().call('POST', '/api/v1/enroll', { body: enrollBody(token), auth: false });
    const checkin = await env.client.device('POST', '/api/v1/checkin', enrolled.data.deviceToken, {
      body: { appliedRevision: null, status: { policySource: 'server' }, installedPackages: [], commandResults: [] }
    });
    const responseKeys = unique(keysReadFrom(agent, 'response'));
    expect(responseKeys).toEqual(expect.arrayContaining(['deviceToken', 'policy', 'checkinIntervalMinutes', 'commands']));
    for (const key of responseKeys) {
      expect(Object.keys({ ...checkin.data, ...enrolled.data }), `chave "${key}" lida pelo app`).toContain(key);
    }
    expect(enrolled.data.deviceToken).toEqual(expect.any(String));
    // Enroll e check-in devolvem o envelope {payload, signature} que applyEnvelope() lê.
    for (const data of [enrolled.data, checkin.data]) {
      expect(unique(keysReadFrom(agent, 'envelope'))).toEqual(['payload', 'signature']);
      expect(Object.keys(data.policy).sort()).toEqual(['payload', 'signature']);
      const signed = JSON.parse(data.policy.payload);
      for (const key of keysReadFrom(agent, 'signed')) expect(signed).toHaveProperty(key);
      expect(signed.format).toBe(/POLICY_FORMAT\s*=\s*"([^"]+)"/.exec(agent)![1]);
      expect(signed.revision).toBe(data.revision);
    }
  });

  it('a oferta de atualização (appUpdate) tem as chaves que SelfUpdater.kt lê, e o app informa a versão que o servidor espera', async () => {
    const { offerFor } = await import('@/lib/appupdate');
    const offer = offerFor(
      { versionCode: 9, versionName: '0.2.9', sha256: 'cd'.repeat(32), size: 1000, downloadUrl: 'https://github.com/x/y/releases/download/t/app-release.apk' },
      3
    )!;
    expect(unique(keysReadFrom(kotlin('SelfUpdater.kt'), 'offer'))).toEqual(unique(Object.keys(offer)));
    // O app só pede o download a um caminho do próprio servidor (ou https), e o servidor serve exatamente esse caminho.
    expect(offer.url).toBe('/api/v1/app-update/9');
    // O versionCode do app vem do BuildConfig, que o Gradle preenche de DPC_VERSION_CODE (CI) — e é isso que o servidor compara.
    expect(kotlin('DeviceAgent.kt')).toMatch(/\.put\("appVersionCode",\s*BuildConfig\.VERSION_CODE\)/);
    expect(readFileSync(join(ROOT, 'app/build.gradle.kts'), 'utf8')).toContain('DPC_VERSION_CODE');
  });

  it('a política assinada tem exatamente as chaves que PolicyConfig.fromJson lê', async () => {
    const source = kotlin('PolicyConfig.kt');
    const { token } = await newEnrollment();
    const enrolled = await new Client().call('POST', '/api/v1/enroll', { body: enrollBody(token), auth: false });
    const policy = JSON.parse(enrolled.data.policy.payload).policy;
    // O app lê a política em `json` e o bloco do Chrome em `chrome`; o servidor não envia nada que o app ignore.
    const topLevel = unique(keysReadFrom(source, 'json'));
    expect(unique(Object.keys(policy))).toEqual(topLevel);
    expect(unique(Object.keys(policy.chrome))).toEqual(unique(keysReadFrom(source, 'chrome')));
  });
});

describe('assinatura: o servidor assina e o app (JCA) verifica', () => {
  const javaAvailable = spawnSync('java', ['-version']).status === 0;

  function verifyWithJava(publicKey: string, payload: string, signature: string): boolean {
    writeFileSync(join(tmp, 'key'), publicKey);
    writeFileSync(join(tmp, 'payload'), payload);
    writeFileSync(join(tmp, 'sig'), signature);
    const run = spawnSync('java', [join(__dirname, 'java/PolicyVerify.java'), join(tmp, 'key'), join(tmp, 'payload'), join(tmp, 'sig')], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return run.stdout.trim().split('\n').pop() === 'true';
  }

  it.skipIf(!javaAvailable)('a política assinada pelo servidor passa na verificação do PolicySignature.kt (SHA256withECDSA/X.509)', async () => {
    expect(kotlin('PolicySignature.kt')).toContain('Signature.getInstance("SHA256withECDSA")');
    expect(kotlin('PolicySignature.kt')).toContain('X509EncodedKeySpec');
    const { token } = await newEnrollment();
    const enrolled = await new Client().call('POST', '/api/v1/enroll', { body: enrollBody(token), auth: false });
    const { payload, signature } = enrolled.data.policy;
    expect(verifyWithJava(env.publicKey, payload, signature)).toBe(true);
    // Qualquer alteração do texto assinado, ou uma chave diferente, é recusada.
    expect(verifyWithJava(env.publicKey, payload.replace('"kioskMode":true', '"kioskMode":false'), signature)).toBe(false);
    expect(verifyWithJava(publicKeyBase64(loadSigningKey(generateSigningKeyPem())), payload, signature)).toBe(false);
  });
});

describe('comandos e download de APK <-> CommandExecutor / ServerClient', () => {
  it('install_app/uninstall_app trazem as chaves que o CommandExecutor lê e o download é autenticado', async () => {
    const executor = kotlin('CommandExecutor.kt');
    const sha = 'ab'.repeat(32);
    const external = 'https://downloads.example.com/pos.apk';
    const app = await (await store()).createApp({
      packageName: 'com.exemplo.pos', label: 'POS', versionName: '1.0', versionCode: 1, sha256: sha, size: 1234,
      storage: 'external', location: external, createdBy: 'admin'
    });

    const { token } = await newEnrollment();
    const enrolled = await new Client().call('POST', '/api/v1/enroll', { body: enrollBody(token), auth: false });
    const deviceToken = enrolled.data.deviceToken as string;
    const queue = (type: string, payload: object) => admin.call('POST', `/api/devices/${enrolled.data.deviceId}/commands`, { body: { type, payload } });
    expect((await queue('install_app', { appId: app.id })).status).toBe(201);
    expect((await queue('uninstall_app', { packageName: 'com.exemplo.velho' })).status).toBe(201);

    const checkin = await env.client.device('POST', '/api/v1/checkin', deviceToken, {
      body: { appliedRevision: enrolled.data.revision, status: { policySource: 'server' }, installedPackages: [], commandResults: [] }
    });
    const commands = checkin.data.commands as Array<{ id: string; type: string; payload: Record<string, any> }>;
    expect(commands.map((c) => c.type).sort()).toEqual(['install_app', 'uninstall_app']);
    for (const command of commands) expect(Object.keys(command).sort()).toEqual(['id', 'payload', 'type']);

    const install = commands.find((c) => c.type === 'install_app')!.payload;
    for (const key of ['packageName', 'url', 'sha256']) expect(typeof install[key]).toBe('string');
    expect(typeof install.size).toBe('number');
    expect(unique(keysReadFrom(executor, 'payload'))).toEqual(['downgrade', 'packageName', 'sha256', 'size', 'url', 'versionCode']);
    expect(typeof install.downgrade).toBe('boolean');
    expect(install.url).toBe(`/api/v1/apks/${sha}`); // caminho relativo ao servidor: ServerClient.openDownload o resolve

    // O download exige o token do aparelho; com ele, o servidor redireciona ao APK (sem repassar o token).
    expect((await env.client.device('GET', install.url, null)).status).toBe(401);
    const download = await env.client.device('GET', install.url, deviceToken);
    expect(download.status).toBe(302);
    expect(download.headers.get('location')).toBe(external);
    expect(download.headers.get('set-cookie')).toBeNull();

    // Resultado do comando: as chaves que o app envia (id, succeeded, message).
    const results = commands.map((c) => ({ id: c.id, succeeded: true, message: 'ok' }));
    const done = await env.client.device('POST', '/api/v1/checkin', deviceToken, {
      body: { appliedRevision: enrolled.data.revision, status: { policySource: 'server' }, installedPackages: [], commandResults: results }
    });
    expect(done.status).toBe(200);
    expect(done.data.commands).toEqual([]);
    const history = (await admin.call('GET', `/api/devices/${enrolled.data.deviceId}/commands`)).data.commands;
    expect(history.every((c: any) => c.status === 'succeeded')).toBe(true);
  });
});
