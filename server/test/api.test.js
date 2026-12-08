import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { Store } from '../src/store.js';
import { generateSigningKeyPem, loadSigningKey, publicKeyBase64, verifyText } from '../src/signing.js';
import { hashPassword } from '../src/security.js';

const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
const RELEASE = {
  packageName: 'br.arthur.rainha.dpc',
  receiver: 'br.arthur.rainha.dpc.AdminReceiver',
  apkUrl: 'https://downloads.example.com/rainha-dpc.apk',
  signatureChecksum: 'A'.repeat(43),
  serverUrl: 'https://dpc.example.com'
};

let dir;
let server;
let base;
let store;
let publicKey;
let csrf;
let cookie;

// Minimal ZIP-looking payload: APKs are zip archives, and the server only checks the magic bytes.
const fakeApk = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fake apk body for tests')]);

async function call(method, path, { body, json = true, headers = {}, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (cookie) init.headers.cookie = cookie;
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const response = await fetch(base + path, init);
  const setCookie = response.headers.get('set-cookie');
  const text = await response.text();
  let data = text;
  if (json && text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: response.status, data, setCookie, headers: response.headers };
}

const adminCall = (method, path, options = {}) =>
  call(method, path, { ...options, headers: { ...(options.headers ?? {}), 'x-csrf-token': csrf } });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dpc-test-'));
  store = new Store(':memory:');
  const pem = generateSigningKeyPem();
  const signingKey = loadSigningKey(pem);
  publicKey = publicKeyBase64(signingKey);
  store.createAdmin(ADMIN.username, await hashPassword(ADMIN.password));
  const config = {
    apkDir: join(dir, 'apks'),
    maxApkBytes: 1024 * 1024,
    secureCookies: false,
    sessionHours: 1,
    publicUrl: 'https://dpc.example.com'
  };
  const handler = createApp({ store, config, signingKey });
  server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test('dashboard is served with security headers and API needs a session', async () => {
  const page = await call('GET', '/', { json: false });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');

  const anonymous = await call('GET', '/api/devices');
  assert.equal(anonymous.status, 401);
});

test('login rejects a wrong password and issues a session cookie for the right one', async () => {
  const wrong = await call('POST', '/api/auth/login', { body: { username: ADMIN.username, password: 'nope' } });
  assert.equal(wrong.status, 401);

  const ok = await call('POST', '/api/auth/login', { body: ADMIN });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /dpc_session=.*HttpOnly.*SameSite=Strict/);
  cookie = ok.setCookie.split(';')[0];
  csrf = ok.data.csrfToken;
  assert.ok(csrf.length > 20);
});

test('mutating admin requests without the CSRF token are refused', async () => {
  const response = await call('PUT', '/api/policy', { body: {} });
  assert.equal(response.status, 403);
});

test('global policy can be saved, validated and read back', async () => {
  const invalid = await adminCall('PUT', '/api/policy', { body: { allowedPackages: ['bad'] } });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.data.details.length >= 1);

  const saved = await adminCall('PUT', '/api/policy', {
    body: {
      allowedPackages: ['com.android.chrome', 'de.mm20.launcher2'],
      blockUnlistedApps: true,
      allowLocalChanges: false,
      chrome: { homepage: 'https://portal.example.com', blocklist: ['*'], allowlist: ['https://portal.example.com'] }
    }
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.policy.chrome.homepage, 'https://portal.example.com');
  assert.equal(saved.data.updatedBy, ADMIN.username);

  const read = await adminCall('GET', '/api/policy');
  assert.equal(read.data.revision, saved.data.revision);
});

test('enrollment is refused until the DPC release settings are complete, then issues a QR payload', async () => {
  const early = await adminCall('POST', '/api/enrollments', { body: { label: 'Caixa 1' } });
  assert.equal(early.status, 409, 'serverUrl is set via PUBLIC_URL but apkUrl and checksum are missing');

  const badRelease = await adminCall('PUT', '/api/settings/dpc-release', { body: { ...RELEASE, apkUrl: 'http://insecure.example/a.apk' } });
  assert.equal(badRelease.status, 400);

  const release = await adminCall('PUT', '/api/settings/dpc-release', { body: RELEASE });
  assert.equal(release.status, 200);

  const created = await adminCall('POST', '/api/enrollments', { body: { label: 'Caixa 1', expiresInHours: 2 } });
  assert.equal(created.status, 201);
  assert.match(created.data.qrDataUrl, /^data:image\/png;base64,/);
  const extras = created.data.provisioning['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'];
  assert.equal(extras.serverUrl, 'https://dpc.example.com');
  assert.equal(created.data.provisioning['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME'],
    'br.arthur.rainha.dpc/br.arthur.rainha.dpc.AdminReceiver');
  assert.equal(extras.enrollmentToken, created.data.token);
  enrollmentToken = created.data.token;
  enrollmentId = created.data.enrollment.id;

  const list = await adminCall('GET', '/api/enrollments');
  assert.equal(list.data.enrollments[0].status, 'active');
  assert.equal(JSON.stringify(list.data).includes(enrollmentToken), false, 'token is never listed again');
});

let enrollmentToken;
let enrollmentId;
let deviceId;
let deviceToken;
let appId;
let apkSha;

test('device enrolls with the one-time token and receives a signed policy', async () => {
  const response = await call('POST', '/api/v1/enroll', {
    body: {
      enrollmentToken,
      device: { model: 'Pixel Test', manufacturer: 'Acme', androidVersion: '15', sdkInt: 35 }
    }
  });
  assert.equal(response.status, 201);
  deviceId = response.data.deviceId;
  deviceToken = response.data.deviceToken;
  assert.equal(response.data.checkinIntervalMinutes, 15);
  assert.equal(verifyText(publicKey, response.data.policy.payload, response.data.policy.signature), true);
  const signed = JSON.parse(response.data.policy.payload);
  assert.deepEqual(signed.policy.allowedPackages, ['com.android.chrome', 'de.mm20.launcher2']);
});

test('enrollment token cannot be reused', async () => {
  const again = await call('POST', '/api/v1/enroll', {
    body: { enrollmentToken, device: { model: 'Other' } }
  });
  assert.equal(again.status, 403);
  assert.match(again.data.error, /used/);
});

test('device check-in without a valid token is refused', async () => {
  const response = await call('POST', '/api/v1/checkin', { body: {}, headers: { authorization: 'Bearer short' } });
  assert.equal(response.status, 401);
});

test('check-in reports status, returns no policy when in sync, and delivers queued commands', async () => {
  const auth = { authorization: `Bearer ${deviceToken}` };
  const first = await call('POST', '/api/v1/checkin', {
    body: { status: { policySource: 'remote', kioskActive: true, lastError: 'x'.repeat(900), batteryPercent: 88 } , installedPackages: ['com.android.chrome', 'bad name'] },
    headers: auth
  });
  assert.equal(first.status, 200);
  assert.ok(first.data.policy, 'first check-in carries the policy because the device has none applied');

  const afterFirst = await adminCall('GET', `/api/devices/${deviceId}`);
  assert.equal(afterFirst.data.status.lastError.length, 500, 'oversized error text is truncated');
  assert.deepEqual(afterFirst.data.installedPackages, ['com.android.chrome'], 'invalid package names are dropped');

  const { revision } = first.data;
  // Status is a snapshot: each check-in replaces the previous one, so the device reports it every time.
  const synced = await call('POST', '/api/v1/checkin', {
    body: { appliedRevision: revision, status: { policySource: 'remote', batteryPercent: 88 } },
    headers: auth
  });
  assert.equal(synced.data.policy, null);
  assert.deepEqual(synced.data.commands, []);

  const detail = await adminCall('GET', `/api/devices/${deviceId}`);
  assert.equal(detail.data.status.batteryPercent, 88);
  assert.equal(detail.data.inSync, true);
  assert.equal(detail.data.online, true);
});

test('device-specific override changes only that device and is validated', async () => {
  const bad = await adminCall('PUT', `/api/devices/${deviceId}/override`, { body: { checkinIntervalMinutes: 2 } });
  assert.equal(bad.status, 400);

  const set = await adminCall('PUT', `/api/devices/${deviceId}/override`, {
    body: { allowedPackages: ['com.android.chrome', 'com.example.pos'], kioskMode: null }
  });
  assert.equal(set.status, 200);
  assert.equal(set.data.hasOverride, true);
  assert.equal(set.data.inSync, false, 'effective policy changed, so the device must be re-sent it');

  const checkin = await call('POST', '/api/v1/checkin', { body: { status: {} }, headers: { authorization: `Bearer ${deviceToken}` } });
  const signed = JSON.parse(checkin.data.policy.payload);
  assert.deepEqual(signed.policy.allowedPackages, ['com.android.chrome', 'com.example.pos']);
  assert.equal(signed.policy.kioskMode, true, 'null in the override falls back to the global value');

  await adminCall('PUT', `/api/devices/${deviceId}/override`, { body: {} });
});

test('APKs upload with a verified SHA-256, are listed and can be downloaded by devices', async () => {
  const notZip = await adminCall('POST', '/api/apps?packageName=com.example.pos&label=POS', {
    raw: Buffer.from('plain text'),
    headers: { 'content-type': 'application/octet-stream' }
  });
  assert.equal(notZip.status, 400);

  const upload = await adminCall('POST', '/api/apps?packageName=com.example.pos&label=POS&versionName=1.2.0&versionCode=12', {
    raw: fakeApk,
    headers: { 'content-type': 'application/octet-stream' }
  });
  assert.equal(upload.status, 201);
  appId = upload.data.id;
  apkSha = createHash('sha256').update(fakeApk).digest('hex');
  assert.equal(upload.data.sha256, apkSha);
  assert.equal(upload.data.size, fakeApk.length);
  assert.ok(existsSync(join(dir, 'apks', `${apkSha}.apk`)));

  const download = await fetch(`${base}/api/v1/apks/${apkSha}`, {
    headers: { authorization: `Bearer ${deviceToken}` }
  });
  assert.equal(download.status, 200);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.equals(fakeApk), true, 'downloaded bytes are identical');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), apkSha);

  const anonymous = await fetch(`${base}/api/v1/apks/${apkSha}`);
  assert.equal(anonymous.status, 401);
});

test('admin queues an install command; the device receives it once and reports the result', async () => {
  const queued = await adminCall('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'install_app', payload: { appId } } });
  assert.equal(queued.status, 201);
  assert.equal(queued.data.payload.sha256, apkSha);
  assert.equal(queued.data.payload.url, `/api/v1/apks/${apkSha}`);
  const auth = { authorization: `Bearer ${deviceToken}` };

  const delivered = await call('POST', '/api/v1/checkin', { body: { status: {} }, headers: auth });
  assert.equal(delivered.data.commands.length, 1);
  const commandId = delivered.data.commands[0].id;
  assert.equal(delivered.data.commands[0].type, 'install_app');

  const again = await call('POST', '/api/v1/checkin', { body: { status: {} }, headers: auth });
  assert.equal(again.data.commands.length, 0, 'a sent command is not re-sent immediately');

  const reported = await call('POST', '/api/v1/checkin', {
    body: { status: {}, commandResults: [{ id: commandId, succeeded: true, message: 'installed com.example.pos' }] },
    headers: auth
  });
  assert.equal(reported.status, 200);
  const history = await adminCall('GET', `/api/devices/${deviceId}/commands`);
  assert.equal(history.data.commands[0].status, 'succeeded');
  assert.equal(history.data.commands[0].resultMessage, 'installed com.example.pos');
});

test('unknown command types and invalid uninstall targets are refused', async () => {
  const unknown = await adminCall('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'format_device' } });
  assert.equal(unknown.status, 400);
  const badPackage = await adminCall('POST', `/api/devices/${deviceId}/commands`, { body: { type: 'uninstall_app', payload: { packageName: '../x' } } });
  assert.equal(badPackage.status, 400);
});

test('deleting an app removes its file only when no catalog entry uses it', async () => {
  const removed = await adminCall('DELETE', `/api/apps/${appId}`);
  assert.equal(removed.status, 200);
  assert.equal(existsSync(join(dir, 'apks', `${apkSha}.apk`)), false);
});

test('profiles are validated, unique by name, and start as a copy of the global policy', async () => {
  const invalid = await adminCall('POST', '/api/profiles', { body: { name: 'Caixa', policy: { allowedPackages: ['bad'] } } });
  assert.equal(invalid.status, 400);
  const shortName = await adminCall('POST', '/api/profiles', { body: { name: 'x' } });
  assert.equal(shortName.status, 400);

  const copy = await adminCall('POST', '/api/profiles', { body: { name: 'Cópia do global', description: 'sem política própria' } });
  assert.equal(copy.status, 201);
  const global = await adminCall('GET', '/api/policy');
  assert.deepEqual(copy.data.policy, global.data.policy);
  assert.equal(copy.data.revision, global.data.revision);

  const created = await adminCall('POST', '/api/profiles', {
    body: { name: 'Caixa', description: 'Frente de loja', policy: { allowedPackages: ['com.example.pos'], kioskMode: true } }
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.policy.allowedPackages, ['com.example.pos']);
  profileId = created.data.id;

  const duplicate = await adminCall('POST', '/api/profiles', { body: { name: 'caixa' } });
  assert.equal(duplicate.status, 409, 'names are unique ignoring case');

  const listed = await adminCall('GET', '/api/profiles');
  assert.deepEqual(listed.data.profiles.map((profile) => profile.name), ['Caixa', 'Cópia do global']);

  await adminCall('DELETE', `/api/profiles/${copy.data.id}`);
});

let profileId;
let profiledDeviceId;
let profiledDeviceToken;

test('an enrollment bound to a profile gives the device that profile as its policy', async () => {
  const unknown = await adminCall('POST', '/api/enrollments', { body: { label: 'x', profileId: 'does-not-exist' } });
  assert.equal(unknown.status, 404);

  const created = await adminCall('POST', '/api/enrollments', { body: { label: 'Caixa 2', profileId } });
  assert.equal(created.status, 201);
  const listed = await adminCall('GET', '/api/enrollments');
  assert.equal(listed.data.enrollments.find((item) => item.id === created.data.enrollment.id).profileName, 'Caixa');

  const enrolled = await call('POST', '/api/v1/enroll', {
    body: { enrollmentToken: created.data.token, device: { model: 'Pixel Perfil', manufacturer: 'Acme' } }
  });
  assert.equal(enrolled.status, 201);
  profiledDeviceId = enrolled.data.deviceId;
  profiledDeviceToken = enrolled.data.deviceToken;
  const signed = JSON.parse(enrolled.data.policy.payload);
  assert.deepEqual(signed.policy.allowedPackages, ['com.example.pos'], 'profile policy, not the global one');
  assert.equal(verifyText(publicKey, enrolled.data.policy.payload, enrolled.data.policy.signature), true);

  const detail = await adminCall('GET', `/api/devices/${profiledDeviceId}`);
  assert.equal(detail.data.profileId, profileId);
  assert.equal(detail.data.profileName, 'Caixa');
});

test('editing a profile re-sends the policy to its devices only; the global policy does not reach them', async () => {
  const auth = { authorization: `Bearer ${profiledDeviceToken}` };
  const first = await call('POST', '/api/v1/checkin', { body: { status: {} }, headers: auth });
  const applied = first.data.revision;
  const synced = await call('POST', '/api/v1/checkin', { body: { status: {}, appliedRevision: applied }, headers: auth });
  assert.equal(synced.data.policy, null);

  const globalBefore = (await adminCall('GET', '/api/policy')).data;
  await adminCall('PUT', '/api/policy', { body: { ...globalBefore.policy, allowedPackages: ['com.android.chrome', 'com.example.other'] } });
  const untouched = await call('POST', '/api/v1/checkin', { body: { status: {}, appliedRevision: applied }, headers: auth });
  assert.equal(untouched.data.policy, null, 'a global change does not affect a device that follows a profile');
  await adminCall('PUT', '/api/policy', { body: globalBefore.policy });

  const current = (await adminCall('GET', `/api/profiles/${profileId}`)).data;
  const updated = await adminCall('PUT', `/api/profiles/${profileId}`, {
    body: { name: current.name, description: current.description, policy: { ...current.policy, allowedPackages: ['com.example.pos', 'com.example.scanner'] } }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.deviceCount, 1);
  const resent = await call('POST', '/api/v1/checkin', { body: { status: {}, appliedRevision: applied }, headers: auth });
  assert.deepEqual(JSON.parse(resent.data.policy.payload).policy.allowedPackages, ['com.example.pos', 'com.example.scanner']);
});

test('a device can be moved between a profile and the global policy', async () => {
  const moved = await adminCall('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId } });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.profileName, 'Caixa');
  const detail = await adminCall('GET', `/api/devices/${deviceId}`);
  assert.deepEqual(detail.data.effectivePolicy.allowedPackages, ['com.example.pos', 'com.example.scanner']);

  const back = await adminCall('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId: null } });
  assert.equal(back.data.profileId, null);
  const missing = await adminCall('PUT', `/api/devices/${deviceId}/profile`, { body: { profileId: 'nope' } });
  assert.equal(missing.status, 404);
});

test('a profile in use cannot be deleted; deleting one revokes its pending enrollments', async () => {
  const inUse = await adminCall('DELETE', `/api/profiles/${profileId}`);
  assert.equal(inUse.status, 409);
  const inUseName = (await adminCall('GET', `/api/devices/${profiledDeviceId}`)).data.name;
  assert.deepEqual(inUse.data.details, [inUseName], 'the error lists the devices that block the deletion');

  const pending = await adminCall('POST', '/api/enrollments', { body: { label: 'Pendente', profileId } });
  assert.equal(pending.status, 201);

  await adminCall('PUT', `/api/devices/${profiledDeviceId}/profile`, { body: { profileId: null } });
  const removed = await adminCall('DELETE', `/api/profiles/${profileId}`);
  assert.equal(removed.status, 200);

  const enrollments = await adminCall('GET', '/api/enrollments');
  const entry = enrollments.data.enrollments.find((item) => item.id === pending.data.enrollment.id);
  assert.equal(entry.status, 'revoked');
  assert.equal(entry.profileId, null);
  const stillThere = await adminCall('GET', `/api/devices/${profiledDeviceId}`);
  assert.equal(stillThere.data.profileId, null);
});

test('summary counts devices, profiles and pending enrollments', async () => {
  const summary = await adminCall('GET', '/api/summary');
  assert.equal(summary.status, 200);
  assert.equal(summary.data.devices, 2);
  assert.equal(summary.data.online, 2);
  assert.equal(summary.data.offline, 0);
  assert.equal(summary.data.profiles, 0);
  assert.ok(Array.isArray(summary.data.recentDevices) && summary.data.recentDevices.length === 2);
  assert.ok(summary.data.recentActivity.length > 0 && summary.data.recentActivity.length <= 6);
  await adminCall('DELETE', `/api/devices/${profiledDeviceId}`);
});

test('retiring a device revokes its token', async () => {
  const retired = await adminCall('DELETE', `/api/devices/${deviceId}`);
  assert.equal(retired.status, 200);
  const checkin = await call('POST', '/api/v1/checkin', { body: {}, headers: { authorization: `Bearer ${deviceToken}` } });
  assert.equal(checkin.status, 401);
});

test('audit log records administrative actions', async () => {
  const audit = await adminCall('GET', '/api/audit');
  const actions = audit.data.entries.map((entry) => entry.action);
  assert.ok(actions.includes('policy.update'));
  assert.ok(actions.includes('device.enroll'));
  assert.ok(actions.includes('device.retire'));
});

test('logout invalidates the session', async () => {
  const out = await adminCall('POST', '/api/auth/logout');
  assert.equal(out.status, 200);
  const after = await call('GET', '/api/auth/me');
  assert.equal(after.status, 401);
});
