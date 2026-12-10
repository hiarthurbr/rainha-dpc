import QRCode from 'qrcode';
import { config } from '@/lib/config';
import { HttpError } from '@/lib/http';
import {
  defaultPolicy,
  effectivePolicy,
  isPlainObject,
  policyRevision,
  validateOverride,
  ValidationError,
  type Policy
} from '@/lib/policy';
import { buildSignedPolicy, configuredSigningKey } from '@/lib/signing';
import type { Device, Profile, Store } from '@/lib/store';

export const ONLINE_WINDOW_MS = 60 * 60 * 1000;
export const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
export const COMMAND_TYPES = new Set(['install_app', 'uninstall_app', 'reboot', 'lock_now', 'sync', 'reset_local_password']);

/** Payload do comando `install_app`: o aparelho baixa de `url` (autenticado) e confere sha256/tamanho. */
export async function installPayloadFor(s: Store, appId: string, options: { downgrade?: boolean } = {}): Promise<Record<string, unknown>> {
  const app = await s.getApp(appId);
  if (!app) throw new HttpError(404, 'app not found in the catalog');
  return {
    appId: app.id,
    packageName: app.packageName,
    versionName: app.versionName,
    versionCode: app.versionCode,
    sha256: app.sha256,
    size: app.size,
    url: `/api/v1/apks/${app.sha256}`,
    // Rollback: o aparelho tem uma versão mais nova, que precisa ser desinstalada antes (os dados do app se perdem).
    downgrade: options.downgrade === true
  };
}

export type Release = { packageName: string; receiver: string; apkUrl: string; signatureChecksum: string; serverUrl: string };

export const DEFAULT_RELEASE: Release = Object.freeze({
  packageName: 'br.arthur.rainha.dpc',
  receiver: 'br.arthur.rainha.dpc.AdminReceiver',
  apkUrl: '',
  signatureChecksum: '',
  serverUrl: ''
});

export type GlobalPolicyRecord = { policy: Policy; revision: string; updatedAt: string | null; updatedBy: string | null };

export async function currentGlobalPolicy(s: Store): Promise<GlobalPolicyRecord> {
  const saved = await s.getSetting<GlobalPolicyRecord>('global_policy');
  if (saved) return saved;
  const policy = defaultPolicy();
  return { policy, revision: policyRevision(policy), updatedAt: null, updatedBy: null };
}

/** Release do DPC usado no QR. Valores salvos no painel vencem; as variáveis de ambiente são o padrão. */
export async function currentRelease(s: Store, requestOrigin?: string): Promise<Release> {
  const saved = (await s.getSetting<Partial<Release>>('dpc_release')) ?? {};
  const origin = requestOrigin && requestOrigin.startsWith('https://') ? requestOrigin : '';
  return {
    ...DEFAULT_RELEASE,
    apkUrl: process.env.DPC_APK_URL ?? '',
    signatureChecksum: process.env.DPC_APK_CHECKSUM ?? '',
    ...saved,
    serverUrl: saved.serverUrl || config.publicUrl || origin
  };
}

/** Dados necessários para calcular a política de vários dispositivos sem consultar o banco a cada um. */
export type PolicyContext = { global: GlobalPolicyRecord; profiles: Map<string, Profile> };

export async function loadPolicyContext(s: Store): Promise<PolicyContext> {
  const [global, profiles] = await Promise.all([currentGlobalPolicy(s), s.listProfiles()]);
  return { global, profiles: new Map(profiles.map((profile) => [profile.id, profile])) };
}

/** Base sobre a qual o override do dispositivo é aplicado: política do perfil, ou a global se não houver perfil. */
export function basePolicyFor(device: Device, ctx: PolicyContext): Policy {
  const profile = device.profileId ? ctx.profiles.get(device.profileId) : undefined;
  return profile ? profile.policy : ctx.global.policy;
}

export function devicePolicy(device: Device, ctx: PolicyContext) {
  const policy = effectivePolicy(basePolicyFor(device, ctx), device.override);
  return { policy, revision: policyRevision(policy) };
}

/** Problemas que uma nova política base causaria nos overrides dos dispositivos dados. */
export function overrideConflicts(basePolicy: Policy, devices: Device[]): string[] {
  return devices
    .filter((device) => Object.keys(device.override).length > 0)
    .flatMap((device) => {
      try {
        validateOverride(basePolicy, device.override);
        return [];
      } catch (error) {
        return [`${device.name}: ${(error as Error).message}`];
      }
    });
}

export function summarizeDevice(device: Device, ctx: PolicyContext) {
  const { revision } = devicePolicy(device, ctx);
  const lastSeen = device.lastSeenAt ? Date.parse(device.lastSeenAt) : 0;
  const profile = device.profileId ? ctx.profiles.get(device.profileId) : undefined;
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
    profileName: profile?.name ?? null,
    appliedRevision: device.appliedRevision,
    effectiveRevision: revision,
    inSync: device.appliedRevision === revision,
    policySource: device.status?.policySource ?? null,
    localChanges: Boolean(device.status?.localChanges)
  };
}

export function summarizeProfile(profile: Profile, deviceCount: number) {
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

/** Envelope assinado que o aparelho recebe: o texto exato assinado, que o DPC confere antes de aplicar. */
export function signedEnvelopeFor(device: Device, ctx: PolicyContext) {
  const { policy, revision } = devicePolicy(device, ctx);
  return { revision, policy, envelope: buildSignedPolicy(configuredSigningKey(), revision, policy) };
}

export function sanitizeStatus(status: unknown): Record<string, unknown> {
  if (!isPlainObject(status)) return {};
  const out: Record<string, unknown> = {};
  if (typeof status.policySource === 'string') out.policySource = status.policySource.slice(0, 20);
  if (typeof status.localChanges === 'boolean') out.localChanges = status.localChanges;
  if (typeof status.kioskActive === 'boolean') out.kioskActive = status.kioskActive;
  if (typeof status.deviceOwner === 'boolean') out.deviceOwner = status.deviceOwner;
  if (typeof status.appVersion === 'string') out.appVersion = status.appVersion.slice(0, 40);
  if (Number.isInteger(status.appVersionCode) && status.appVersionCode > 0 && status.appVersionCode <= 2_000_000_000) {
    out.appVersionCode = status.appVersionCode;
  }
  if (typeof status.lastError === 'string') out.lastError = status.lastError.slice(0, 500);
  if (Number.isInteger(status.batteryPercent) && status.batteryPercent >= 0 && status.batteryPercent <= 100) {
    out.batteryPercent = status.batteryPercent;
  }
  return out;
}

export function sanitizePackages(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((p): p is string => typeof p === 'string' && PACKAGE_RE.test(p)))].slice(0, 2000).sort();
}

/** versionCode por pacote, como o aparelho informa: só pacotes válidos e inteiros plausíveis. */
export function sanitizeVersions(value: unknown): Record<string, number> {
  if (!isPlainObject(value)) return {};
  const out: Record<string, number> = {};
  for (const [packageName, code] of Object.entries(value).slice(0, 2000)) {
    if (PACKAGE_RE.test(packageName) && Number.isInteger(code) && (code as number) >= 0 && (code as number) <= 9_007_199_254_740_991) {
      out[packageName] = code as number;
    }
  }
  return out;
}

export function requireHttpsUrl(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^https:\/\/[^\s]+$/i.test(value.trim())) {
    throw new ValidationError([`${field} must be an https:// URL`]);
  }
  return value.trim().replace(/\/+$/, '');
}

export function assertReleaseComplete(release: Release): void {
  const missing: string[] = [];
  if (!release.apkUrl) missing.push('apkUrl');
  if (!release.signatureChecksum) missing.push('signatureChecksum');
  if (!release.serverUrl) missing.push('serverUrl (defina PUBLIC_URL ou o release do DPC)');
  if (missing.length) throw new HttpError(409, 'DPC release settings are incomplete', missing);
}

/**
 * Payload de provisionamento do Android Enterprise (QR). O token de enrollment viaja só dentro deste QR de uso único;
 * `serverUrl` e `enrollmentToken` são lidos pelo ProvisioningActivity do app.
 */
export async function provisioningFor(release: Release, enrollmentToken: string) {
  assertReleaseComplete(release);
  const payload = {
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': `${release.packageName}/${release.receiver}`,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': release.signatureChecksum,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': release.apkUrl,
    // Sem isto o provisionamento remove "para este usuário" os apps de sistema que o fabricante não marcou como
    // obrigatórios (Chrome, ferramentas do coletor...), e eles passam a aparecer como "Not installed for this user".
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { serverUrl: release.serverUrl, enrollmentToken }
  };
  const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: 'M', margin: 2, width: 360 });
  return { payload, qrDataUrl };
}

export async function profileInput(
  body: any,
  existing: { id?: string; findByName: (name: string) => Promise<Profile | null> }
): Promise<{ name: string; description: string }> {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 80) throw new ValidationError(['name must have between 2 and 80 characters']);
  const description = body.description === undefined ? '' : body.description;
  if (typeof description !== 'string' || description.length > 300) {
    throw new ValidationError(['description must be a string of at most 300 characters']);
  }
  const clash = await existing.findByName(name);
  if (clash && clash.id !== existing.id) throw new HttpError(409, 'a profile with this name already exists');
  return { name, description: description.trim() };
}
