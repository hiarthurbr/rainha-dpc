import { createReadStream, promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { FailureLimiter, randomToken, sha256Hex, verifyPassword } from './security.js';
import {
  defaultPolicy,
  effectivePolicy,
  isPlainObject,
  normalizePolicy,
  policyRevision,
  validateOverride,
  ValidationError
} from './policy.js';
import { buildSignedPolicy } from './signing.js';
import { apkPath, removeApkFile, SHA256_RE, storeUpload } from './apks.js';
import { applySecurityHeaders, HttpError, parseCookies, readJson, Router, sendError, sendJson } from './http.js';

// Hash compared against when a username is unknown, so failed logins take the same time either way.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

export const SESSION_COOKIE = 'dpc_session';
export const DEFAULT_RELEASE = Object.freeze({
  packageName: 'br.arthur.rainha.dpc',
  receiver: 'br.arthur.rainha.dpc.AdminReceiver',
  apkUrl: '',
  signatureChecksum: '',
  serverUrl: ''
});
const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const ONLINE_WINDOW_MS = 60 * 60 * 1000;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8']
};
const COMMAND_TYPES = new Set(['install_app', 'uninstall_app', 'reboot', 'lock_now', 'sync', 'reset_local_password']);

/** Builds the HTTP request handler. Dependencies are injected so tests can use an in-memory database. */
export function createApp({ store, config, signingKey, limiter = new FailureLimiter() }) {
  const router = new Router();

  // ---- shared helpers -----------------------------------------------------------

  function currentGlobalPolicy() {
    const saved = store.getSetting('global_policy');
    if (saved) return saved;
    const policy = defaultPolicy();
    return { policy, revision: policyRevision(policy), updatedAt: null, updatedBy: null };
  }

  function currentRelease() {
    const saved = store.getSetting('dpc_release') ?? {};
    return {
      ...DEFAULT_RELEASE,
      ...saved,
      serverUrl: saved.serverUrl || config.publicUrl
    };
  }

  /** The policy a device's override is applied to: its profile's policy, or the global policy when it has none. */
  function basePolicyFor(device) {
    const profile = device.profileId ? store.getProfile(device.profileId) : null;
    return profile ? profile.policy : currentGlobalPolicy().policy;
  }

  function devicePolicy(device) {
    const policy = effectivePolicy(basePolicyFor(device), device.override);
    const revision = policyRevision(policy);
    return { policy, revision };
  }

  /** Returns the problems that a new base policy would cause for the given devices' overrides. */
  function overrideConflicts(basePolicy, devices) {
    return devices
      .filter((device) => Object.keys(device.override).length > 0)
      .flatMap((device) => {
        try {
          validateOverride(basePolicy, device.override);
          return [];
        } catch (error) {
          return [`${device.name}: ${error.message}`];
        }
      });
  }

  function summarizeProfile(profile, deviceCount) {
    return {
      id: profile.id,
      name: profile.name,
      description: profile.description,
      policy: profile.policy,
      revision: policyRevision(profile.policy),
      deviceCount,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      updatedBy: profile.updatedBy
    };
  }

  function profileInput(body, { existingId } = {}) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 80) throw new ValidationError(['name must have between 2 and 80 characters']);
    const description = body.description === undefined ? '' : body.description;
    if (typeof description !== 'string' || description.length > 300) {
      throw new ValidationError(['description must be a string of at most 300 characters']);
    }
    const clash = store.findProfileByName(name);
    if (clash && clash.id !== existingId) throw new HttpError(409, 'a profile with this name already exists');
    return { name, description: description.trim() };
  }

  function requireProfile(id) {
    const profile = store.getProfile(String(id));
    if (!profile) throw new HttpError(404, 'profile not found');
    return profile;
  }

  function summarizeDevice(device) {
    const { revision } = devicePolicy(device);
    const lastSeen = device.lastSeenAt ? Date.parse(device.lastSeenAt) : 0;
    return {
      id: device.id,
      name: device.name,
      model: device.model,
      manufacturer: device.manufacturer,
      androidVersion: device.androidVersion,
      sdkInt: device.sdkInt,
      enrolledAt: device.enrolledAt,
      lastSeenAt: device.lastSeenAt,
      online: !device.retiredAt && Date.now() - lastSeen < ONLINE_WINDOW_MS,
      retired: Boolean(device.retiredAt),
      hasOverride: Object.keys(device.override).length > 0,
      profileId: device.profileId,
      profileName: device.profileId ? store.getProfile(device.profileId)?.name ?? null : null,
      appliedRevision: device.appliedRevision,
      effectiveRevision: revision,
      inSync: device.appliedRevision === revision,
      policySource: device.status?.policySource ?? null,
      localChanges: Boolean(device.status?.localChanges)
    };
  }

  function signedEnvelopeFor(device) {
    const { policy, revision } = devicePolicy(device);
    return { revision, policy, envelope: buildSignedPolicy(signingKey, revision, policy) };
  }

  function authAdmin(req, mutating) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) throw new HttpError(401, 'sign in required');
    const session = store.findSession(sha256Hex(token));
    if (!session || Date.parse(session.expires_at) < Date.now()) throw new HttpError(401, 'session expired, sign in again');
    if (mutating && req.headers['x-csrf-token'] !== session.csrf_token) {
      throw new HttpError(403, 'invalid CSRF token, reload the page');
    }
    return { id: session.admin_id, username: session.username, csrfToken: session.csrf_token };
  }

  function authDevice(req) {
    const header = req.headers.authorization ?? '';
    const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header);
    if (!match) throw new HttpError(401, 'device token required');
    const device = store.findDeviceByTokenHash(sha256Hex(match[1]));
    if (!device) throw new HttpError(401, 'unknown or retired device');
    return device;
  }

  function requireDevice(ctx) {
    const device = store.getDevice(ctx.params.id);
    if (!device) throw new HttpError(404, 'device not found');
    return device;
  }

  function sanitizeStatus(status) {
    if (!isPlainObject(status)) return {};
    const out = {};
    if (typeof status.policySource === 'string') out.policySource = status.policySource.slice(0, 20);
    if (typeof status.localChanges === 'boolean') out.localChanges = status.localChanges;
    if (typeof status.kioskActive === 'boolean') out.kioskActive = status.kioskActive;
    if (typeof status.deviceOwner === 'boolean') out.deviceOwner = status.deviceOwner;
    if (typeof status.appVersion === 'string') out.appVersion = status.appVersion.slice(0, 40);
    if (typeof status.lastError === 'string') out.lastError = status.lastError.slice(0, 500);
    if (Number.isInteger(status.batteryPercent) && status.batteryPercent >= 0 && status.batteryPercent <= 100) {
      out.batteryPercent = status.batteryPercent;
    }
    return out;
  }

  function sanitizePackages(list) {
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((p) => typeof p === 'string' && PACKAGE_RE.test(p)))].slice(0, 2000).sort();
  }

  function requireHttpsUrl(value, field) {
    if (typeof value !== 'string' || !/^https:\/\/[^\s]+$/i.test(value.trim())) {
      throw new ValidationError([`${field} must be an https:// URL`]);
    }
    return value.trim().replace(/\/+$/, '');
  }

  function assertReleaseComplete() {
    const release = currentRelease();
    const missing = [];
    if (!release.apkUrl) missing.push('apkUrl');
    if (!release.signatureChecksum) missing.push('signatureChecksum');
    if (!release.serverUrl) missing.push('serverUrl (set PUBLIC_URL or the DPC release settings)');
    if (missing.length) throw new HttpError(409, 'DPC release settings are incomplete', missing);
    return release;
  }

  /** Android Enterprise QR provisioning payload. The enrollment token travels only inside this one-time QR. */
  async function provisioningFor(enrollmentToken) {
    const release = assertReleaseComplete();
    const payload = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': `${release.packageName}/${release.receiver}`,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': release.signatureChecksum,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': release.apkUrl,
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
        serverUrl: release.serverUrl,
        enrollmentToken
      }
    };
    const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 360
    });
    return { payload, qrDataUrl };
  }

  // ---- admin: authentication -------------------------------------------------------

  router.post('/api/auth/login', async (ctx) => {
    const body = await readJson(ctx.req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const key = `${username.toLowerCase()}|${ctx.req.socket.remoteAddress ?? ''}`;
    if (limiter.isBlocked(key)) throw new HttpError(429, 'too many failed sign-in attempts, try again in 15 minutes');
    const admin = username ? store.findAdmin(username) : null;
    const valid = await verifyPassword(password, admin ? admin.password_hash : DUMMY_HASH);
    if (!admin || !valid) {
      limiter.recordFailure(key);
      store.addAudit(username || '(unknown)', 'login.failed', null, null);
      throw new HttpError(401, 'invalid username or password');
    }
    limiter.reset(key);
    const token = randomToken(32);
    const csrf = randomToken(24);
    store.createSession(sha256Hex(token), admin.id, csrf, new Date(Date.now() + config.sessionHours * 3600e3).toISOString());
    store.addAudit(admin.username, 'login', null, null);
    sendJson(ctx.res, 200, { username: admin.username, csrfToken: csrf }, {
      'Set-Cookie': cookieHeader(token, config.sessionHours * 3600)
    });
  });

  router.post('/api/auth/logout', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const token = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    store.deleteSession(sha256Hex(token));
    store.addAudit(admin.username, 'logout', null, null);
    sendJson(ctx.res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
  });

  router.get('/api/auth/me', async (ctx) => {
    const admin = authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, { username: admin.username, csrfToken: admin.csrfToken });
  });

  // ---- admin: global policy ---------------------------------------------------------

  router.get('/api/policy', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, currentGlobalPolicy());
  });

  router.put('/api/policy', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const policy = normalizePolicy(await readJson(ctx.req));
    const revision = policyRevision(policy);
    // Every override of a device that follows the global policy must still be valid under the new one.
    const conflicts = overrideConflicts(policy, store.listDevices().filter((device) => !device.profileId));
    if (conflicts.length) throw new ValidationError(['device overrides would become invalid', ...conflicts]);
    const saved = { policy, revision, updatedAt: new Date().toISOString(), updatedBy: admin.username };
    store.setSetting('global_policy', saved);
    store.addAudit(admin.username, 'policy.update', 'global', { revision });
    sendJson(ctx.res, 200, saved);
  });

  // ---- admin: profiles (named policies a device can follow instead of the global one) ---------

  router.get('/api/profiles', async (ctx) => {
    authAdmin(ctx.req, false);
    const counts = new Map();
    for (const device of store.listDevices()) {
      if (device.profileId && !device.retiredAt) counts.set(device.profileId, (counts.get(device.profileId) ?? 0) + 1);
    }
    sendJson(ctx.res, 200, { profiles: store.listProfiles().map((profile) => summarizeProfile(profile, counts.get(profile.id) ?? 0)) });
  });

  router.post('/api/profiles', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const body = await readJson(ctx.req);
    const { name, description } = profileInput(body);
    // A new profile starts as a copy of the global policy unless one is given.
    const policy = body.policy === undefined ? currentGlobalPolicy().policy : normalizePolicy(body.policy);
    const profile = store.createProfile({ name, description, policy, updatedBy: admin.username });
    store.addAudit(admin.username, 'profile.create', profile.id, { name });
    sendJson(ctx.res, 201, summarizeProfile(profile, 0));
  });

  router.get('/api/profiles/:id', async (ctx) => {
    authAdmin(ctx.req, false);
    const profile = requireProfile(ctx.params.id);
    sendJson(ctx.res, 200, summarizeProfile(profile, store.devicesWithProfile(profile.id).length));
  });

  router.put('/api/profiles/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const profile = requireProfile(ctx.params.id);
    const body = await readJson(ctx.req);
    const { name, description } = profileInput(body, { existingId: profile.id });
    const policy = normalizePolicy(body.policy);
    const devices = store.devicesWithProfile(profile.id);
    const conflicts = overrideConflicts(policy, devices);
    if (conflicts.length) throw new ValidationError(['device overrides would become invalid', ...conflicts]);
    const saved = store.updateProfile(profile.id, { name, description, policy, updatedBy: admin.username });
    store.addAudit(admin.username, 'profile.update', profile.id, { name, revision: policyRevision(policy) });
    sendJson(ctx.res, 200, summarizeProfile(saved, devices.length));
  });

  router.delete('/api/profiles/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const profile = requireProfile(ctx.params.id);
    const devices = store.devicesWithProfile(profile.id);
    if (devices.length) {
      throw new HttpError(409, 'move the devices to another profile before deleting this one', devices.map((device) => device.name));
    }
    store.deleteProfile(profile.id);
    store.addAudit(admin.username, 'profile.delete', profile.id, { name: profile.name });
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---- admin: overview ------------------------------------------------------------------------------

  router.get('/api/summary', async (ctx) => {
    authAdmin(ctx.req, false);
    const devices = store.listDevices().filter((device) => !device.retiredAt).map(summarizeDevice);
    const online = devices.filter((device) => device.online).length;
    sendJson(ctx.res, 200, {
      devices: devices.length,
      online,
      offline: devices.length - online,
      outOfSync: devices.filter((device) => !device.inSync).length,
      withLocalChanges: devices.filter((device) => device.localChanges).length,
      profiles: store.listProfiles().length,
      pendingEnrollments: store.listEnrollments().filter((enrollment) => enrollment.status === 'active').length,
      recentDevices: [...devices].sort((a, b) => String(b.lastSeenAt ?? '').localeCompare(String(a.lastSeenAt ?? ''))).slice(0, 6),
      recentActivity: store.listAudit(6)
    });
  });

  // ---- admin: DPC release (what enrollment QR codes point at) ---------------------------

  router.get('/api/settings/dpc-release', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, currentRelease());
  });

  router.put('/api/settings/dpc-release', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const body = await readJson(ctx.req);
    const release = {
      packageName: String(body.packageName ?? '').trim(),
      receiver: String(body.receiver ?? '').trim(),
      apkUrl: body.apkUrl ? requireHttpsUrl(body.apkUrl, 'apkUrl') : '',
      signatureChecksum: String(body.signatureChecksum ?? '').trim(),
      serverUrl: body.serverUrl ? requireHttpsUrl(body.serverUrl, 'serverUrl') : ''
    };
    const errors = [];
    if (!PACKAGE_RE.test(release.packageName)) errors.push('packageName is not a valid Android package name');
    if (!release.receiver.startsWith(release.packageName)) errors.push('receiver must be inside the DPC package');
    if (release.signatureChecksum && !/^[A-Za-z0-9_-]{43}$/.test(release.signatureChecksum)) {
      errors.push('signatureChecksum must be the URL-safe Base64 SHA-256 of the signing certificate');
    }
    if (errors.length) throw new ValidationError(errors);
    store.setSetting('dpc_release', release);
    store.addAudit(admin.username, 'dpc-release.update', release.packageName, { apkUrl: release.apkUrl });
    sendJson(ctx.res, 200, currentRelease());
  });

  // ---- admin: enrollment ----------------------------------------------------------------------

  router.get('/api/enrollments', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, {
      enrollments: store.listEnrollments().map((enrollment) => ({
        ...enrollment,
        profileName: enrollment.profileId ? store.getProfile(enrollment.profileId)?.name ?? null : null
      }))
    });
  });

  router.post('/api/enrollments', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const body = await readJson(ctx.req);
    const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 100) : 'Novo dispositivo';
    const hours = body.expiresInHours === undefined ? 24 : Number(body.expiresInHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new ValidationError(['expiresInHours must be between 1 and 168']);
    let profile = null;
    if (body.profileId !== undefined && body.profileId !== null && body.profileId !== '') {
      profile = requireProfile(body.profileId);
    }
    assertReleaseComplete();
    const token = randomToken(24);
    const enrollment = store.createEnrollment({
      label,
      tokenHash: sha256Hex(token),
      expiresAt: new Date(Date.now() + hours * 3600e3).toISOString(),
      createdBy: admin.username,
      profileId: profile?.id ?? null
    });
    store.addAudit(admin.username, 'enrollment.create', enrollment.id, { label, profile: profile?.name ?? null });
    const qr = await provisioningFor(token);
    // The token is only ever shown here; the server keeps just its hash.
    sendJson(ctx.res, 201, { enrollment, token, provisioning: qr.payload, qrDataUrl: qr.qrDataUrl });
  });

  router.delete('/api/enrollments/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    store.revokeEnrollment(ctx.params.id);
    store.addAudit(admin.username, 'enrollment.revoke', ctx.params.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---- admin: devices -------------------------------------------------------------------------

  router.get('/api/devices', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, { devices: store.listDevices().map(summarizeDevice) });
  });

  router.get('/api/devices/:id', async (ctx) => {
    authAdmin(ctx.req, false);
    const device = requireDevice(ctx);
    const { policy } = devicePolicy(device);
    sendJson(ctx.res, 200, {
      ...summarizeDevice(device),
      override: device.override,
      effectivePolicy: policy,
      status: device.status,
      installedPackages: device.installedPackages,
      commands: store.listCommands(device.id)
    });
  });

  router.patch('/api/devices/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const device = requireDevice(ctx);
    const body = await readJson(ctx.req);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) throw new ValidationError(['name is required']);
    store.renameDevice(device.id, name);
    store.addAudit(admin.username, 'device.rename', device.id, { name });
    sendJson(ctx.res, 200, summarizeDevice(store.getDevice(device.id)));
  });

  router.put('/api/devices/:id/profile', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const device = requireDevice(ctx);
    if (device.retiredAt) throw new HttpError(409, 'device is retired');
    const body = await readJson(ctx.req);
    const wanted = body.profileId === undefined || body.profileId === null || body.profileId === '' ? null : String(body.profileId);
    const profile = wanted ? requireProfile(wanted) : null;
    const base = profile ? profile.policy : currentGlobalPolicy().policy;
    const conflicts = overrideConflicts(base, [device]);
    if (conflicts.length) throw new ValidationError(['the device override is not valid under this profile', ...conflicts]);
    store.setDeviceProfile(device.id, profile?.id ?? null);
    store.addAudit(admin.username, 'device.profile', device.id, { profile: profile?.name ?? null });
    sendJson(ctx.res, 200, summarizeDevice(store.getDevice(device.id)));
  });

  router.put('/api/devices/:id/override', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const device = requireDevice(ctx);
    const override = validateOverride(basePolicyFor(device), await readJson(ctx.req));
    store.setDeviceOverride(device.id, override);
    store.addAudit(admin.username, 'device.override', device.id, override);
    sendJson(ctx.res, 200, summarizeDevice(store.getDevice(device.id)));
  });

  router.delete('/api/devices/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const device = requireDevice(ctx);
    store.retireDevice(device.id);
    store.addAudit(admin.username, 'device.retire', device.id, { name: device.name });
    sendJson(ctx.res, 200, { ok: true });
  });

  router.post('/api/devices/:id/commands', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const device = requireDevice(ctx);
    if (device.retiredAt) throw new HttpError(409, 'device is retired');
    const body = await readJson(ctx.req);
    const payload = buildCommandPayload(body);
    const command = store.createCommand({ deviceId: device.id, type: body.type, payload, createdBy: admin.username });
    store.addAudit(admin.username, `command.${body.type}`, device.id, payload);
    sendJson(ctx.res, 201, command);
  });

  function buildCommandPayload(body) {
    const type = body.type;
    if (!COMMAND_TYPES.has(type)) throw new ValidationError([`unknown command type "${type}"`]);
    const input = isPlainObject(body.payload) ? body.payload : {};
    switch (type) {
      case 'install_app': {
        const app = store.getApp(String(input.appId ?? ''));
        if (!app) throw new HttpError(404, 'app not found in the catalog');
        return {
          appId: app.id,
          packageName: app.packageName,
          versionName: app.versionName,
          versionCode: app.versionCode,
          sha256: app.sha256,
          size: app.size,
          url: `/api/v1/apks/${app.sha256}`
        };
      }
      case 'uninstall_app': {
        const packageName = String(input.packageName ?? '');
        if (!PACKAGE_RE.test(packageName)) throw new ValidationError(['packageName is not a valid Android package name']);
        return { packageName };
      }
      default:
        return {};
    }
  }

  router.get('/api/devices/:id/commands', async (ctx) => {
    authAdmin(ctx.req, false);
    const device = requireDevice(ctx);
    sendJson(ctx.res, 200, { commands: store.listCommands(device.id) });
  });

  // ---- admin: APK catalog -------------------------------------------------------------------

  router.get('/api/apps', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, { apps: store.listApps() });
  });

  router.post('/api/apps', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const url = new URL(ctx.req.url, 'http://localhost');
    const packageName = (url.searchParams.get('packageName') ?? '').trim();
    if (!PACKAGE_RE.test(packageName)) throw new ValidationError(['packageName query parameter is required and must be a valid package name']);
    const label = (url.searchParams.get('label') ?? packageName).trim().slice(0, 100) || packageName;
    const versionName = (url.searchParams.get('versionName') ?? '').trim().slice(0, 40) || null;
    const versionCodeRaw = url.searchParams.get('versionCode');
    const versionCode = versionCodeRaw && /^\d{1,10}$/.test(versionCodeRaw) ? Number(versionCodeRaw) : null;
    const stored = await storeUpload(ctx.req, { apkDir: config.apkDir, maxBytes: config.maxApkBytes });
    const app = store.createApp({
      packageName,
      label,
      versionName,
      versionCode,
      sha256: stored.sha256,
      size: stored.size,
      createdBy: admin.username
    });
    store.addAudit(admin.username, 'app.upload', app.id, { packageName, sha256: stored.sha256 });
    sendJson(ctx.res, 201, app);
  });

  router.delete('/api/apps/:id', async (ctx) => {
    const admin = authAdmin(ctx.req, true);
    const app = store.getApp(ctx.params.id);
    if (!app) throw new HttpError(404, 'app not found');
    store.deleteApp(app.id);
    if (!store.appBySha256(app.sha256)) await removeApkFile(config.apkDir, app.sha256);
    store.addAudit(admin.username, 'app.delete', app.id, { packageName: app.packageName });
    sendJson(ctx.res, 200, { ok: true });
  });

  router.get('/api/audit', async (ctx) => {
    authAdmin(ctx.req, false);
    sendJson(ctx.res, 200, { entries: store.listAudit(200) });
  });

  // ---- device API ----------------------------------------------------------------------------------

  router.post('/api/v1/enroll', async (ctx) => {
    const body = await readJson(ctx.req);
    const token = typeof body.enrollmentToken === 'string' ? body.enrollmentToken.trim() : '';
    if (token.length < 16 || token.length > 256) throw new HttpError(401, 'invalid enrollment token');
    const enrollment = store.findEnrollmentByTokenHash(sha256Hex(token));
    if (!enrollment) throw new HttpError(401, 'invalid enrollment token');
    const status = store.getEnrollment(enrollment.id).status;
    if (status !== 'active') throw new HttpError(403, `enrollment token is ${status}`);

    const info = isPlainObject(body.device) ? body.device : {};
    const model = cleanText(info.model, 80);
    const manufacturer = cleanText(info.manufacturer, 80);
    const name = cleanText(info.name, 100) || `${manufacturer ?? ''} ${model ?? ''}`.trim() || 'Dispositivo';
    const deviceToken = randomToken(32);
    const device = store.transaction(() => {
      const created = store.createDevice({
        name,
        tokenHash: sha256Hex(deviceToken),
        model,
        manufacturer,
        androidVersion: cleanText(info.androidVersion, 20),
        sdkInt: Number.isInteger(info.sdkInt) ? info.sdkInt : null,
        profileId: enrollment.profile_id && store.getProfile(enrollment.profile_id) ? enrollment.profile_id : null
      });
      if (!store.consumeEnrollment(enrollment.id, created.id)) throw new HttpError(409, 'enrollment token was already used');
      return created;
    });
    store.addAudit('device', 'device.enroll', device.id, { name, enrollment: enrollment.label });
    const { revision, envelope, policy } = signedEnvelopeFor(device);
    sendJson(ctx.res, 201, {
      deviceId: device.id,
      deviceToken,
      checkinIntervalMinutes: policy.checkinIntervalMinutes,
      revision,
      policy: envelope
    });
  });

  router.post('/api/v1/checkin', async (ctx) => {
    const device = authDevice(ctx.req);
    const body = await readJson(ctx.req);
    const results = Array.isArray(body.commandResults) ? body.commandResults.slice(0, 100) : [];
    for (const result of results) {
      if (!isPlainObject(result) || typeof result.id !== 'string') continue;
      store.recordCommandResult(device.id, result.id.slice(0, 64), result.succeeded === true, cleanText(result.message, 500) ?? '');
    }
    store.recordCheckin(device.id, {
      appliedRevision: cleanText(body.appliedRevision, 64),
      status: sanitizeStatus(body.status),
      installedPackages: sanitizePackages(body.installedPackages)
    });
    const fresh = store.getDevice(device.id);
    const { revision, envelope, policy } = signedEnvelopeFor(fresh);
    const commands = store.commandsToDeliver(device.id);
    store.markCommandsSent(commands.map((command) => command.id));
    sendJson(ctx.res, 200, {
      serverTime: new Date().toISOString(),
      checkinIntervalMinutes: policy.checkinIntervalMinutes,
      revision,
      policy: fresh.appliedRevision === revision ? null : envelope,
      commands: commands.map((command) => ({ id: command.id, type: command.type, payload: command.payload }))
    });
  });

  router.get('/api/v1/apks/:sha256', async (ctx) => {
    authDevice(ctx.req);
    const sha = ctx.params.sha256;
    if (!SHA256_RE.test(sha) || !store.appBySha256(sha)) throw new HttpError(404, 'APK not found');
    const path = apkPath(config.apkDir, sha);
    const stat = await fs.stat(path);
    ctx.res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': stat.size,
      'Cache-Control': 'private, max-age=0'
    });
    createReadStream(path).pipe(ctx.res);
    return { streamed: true };
  });

  router.get('/healthz', async (ctx) => {
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---- request dispatch ------------------------------------------------------------------------------

  return async function handle(req, res) {
    applySecurityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (req.method === 'GET' && !path.startsWith('/api/') && path !== '/healthz') {
        return await serveStatic(path, res);
      }
      const { handler, params, pathMatched } = router.match(req.method, path);
      if (!handler) {
        if (pathMatched) throw new HttpError(405, 'method not allowed');
        throw new HttpError(404, 'not found');
      }
      await handler({ req, res, params, url });
    } catch (error) {
      handleError(error, req, res);
    }
  };

  async function serveStatic(path, res) {
    const entry = STATIC_FILES[path];
    if (!entry) throw new HttpError(404, 'not found');
    const data = await fs.readFile(join(PUBLIC_DIR, entry[0]));
    res.writeHead(200, { 'Content-Type': entry[1], 'Content-Length': data.length });
    res.end(data);
  }

  function handleError(error, req, res) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (error instanceof ValidationError) {
      sendError(res, 400, error.message, error.errors);
    } else if (error instanceof HttpError) {
      sendError(res, error.status, error.message, error.details);
    } else {
      console.error(`[${new Date().toISOString()}] ${req.method} ${req.url}:`, error);
      sendError(res, 500, 'internal server error');
    }
  }

  function cookieHeader(value, maxAgeSeconds) {
    const attributes = [
      `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSeconds}`
    ];
    if (config.secureCookies) attributes.push('Secure');
    return attributes.join('; ');
  }
}

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed === '' ? null : trimmed;
}
