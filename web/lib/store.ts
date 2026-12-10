import { randomUUID } from 'node:crypto';
import { getDb, type Queryable, type Row } from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import type { Policy } from '@/lib/policy';

/** Quanto tempo um comando fica em "sent" antes de ser entregue de novo (o aparelho pode ter travado). */
export const COMMAND_REDELIVERY_MS = 10 * 60 * 1000;

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const nowIso = () => new Date().toISOString();
const json = (value: unknown) => JSON.stringify(value ?? null);

export type AdminRow = { id: number; username: string; password_hash: string };
export type SessionRow = { token_hash: string; csrf_token: string; expires_at: string; admin_id: number; username: string };

export type Device = {
  id: string;
  name: string;
  model: string | null;
  manufacturer: string | null;
  androidVersion: string | null;
  sdkInt: number | null;
  profileId: string | null;
  override: Record<string, any>;
  appliedRevision: string | null;
  status: Record<string, any>;
  installedPackages: string[];
  /** versionCode de cada pacote informado pelo aparelho (pode faltar para apps ocultos ou aparelhos antigos). */
  installedVersions: Record<string, number>;
  enrolledAt: string;
  lastSeenAt: string | null;
  retiredAt: string | null;
};

export type Enrollment = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  deviceId: string | null;
  profileId: string | null;
  installAppIds: string[];
  status: 'active' | 'used' | 'revoked' | 'expired';
};

export type Profile = {
  id: string;
  name: string;
  description: string;
  policy: Policy;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
};

export type AppEntry = {
  id: string;
  packageName: string;
  label: string;
  versionName: string | null;
  versionCode: number | null;
  sha256: string;
  size: number;
  /** 'blob' = arquivo privado no Vercel Blob (location é o pathname); 'external' = URL https (location é a URL). */
  storage: 'blob' | 'external';
  location: string;
  createdAt: string;
};

export type Command = {
  id: string;
  deviceId: string;
  type: string;
  payload: Record<string, any>;
  status: 'pending' | 'sent' | 'succeeded' | 'failed';
  resultMessage: string | null;
  createdAt: string;
  sentAt: string | null;
  finishedAt: string | null;
};

export type AuditEntry = {
  id: number;
  actor: string;
  action: string;
  target: string | null;
  detail: unknown;
  createdAt: string;
};

/** Camada de dados fina sobre o Postgres. Colunas JSONB são serializadas/convertidas aqui. */
export class Store {
  constructor(private readonly q: Queryable) {}

  /** Roda `fn` numa transação; o Store recebido usa a mesma conexão. */
  async transaction<T>(fn: (tx: Store) => Promise<T>): Promise<T> {
    return getDb().transaction((tx) => fn(new Store(tx)));
  }

  private async get(text: string, params: unknown[] = []): Promise<Row | null> {
    return (await this.q.query(text, params)).rows[0] ?? null;
  }

  private async all(text: string, params: unknown[] = []): Promise<Row[]> {
    return (await this.q.query(text, params)).rows;
  }

  private async run(text: string, params: unknown[] = []): Promise<number> {
    return (await this.q.query(text, params)).rowCount;
  }

  // ---- administradores e sessões ----------------------------------------------------

  /** Serializa a criação do primeiro administrador entre instâncias (lock de transação do Postgres). */
  async lockSetup(): Promise<void> {
    await this.run('SELECT pg_advisory_xact_lock(7270022)');
  }

  async adminCount(): Promise<number> {
    return Number((await this.get('SELECT COUNT(*)::int AS n FROM admins'))!.n);
  }

  /** Cria o administrador. Devolve null se o usuário já existir. */
  async createAdmin(username: string, passwordHash: string): Promise<AdminRow | null> {
    const row = await this.get(
      'INSERT INTO admins (username, password_hash, created_at) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING RETURNING id, username, password_hash',
      [username, passwordHash, nowIso()]
    );
    return row ? { id: Number(row.id), username: row.username, password_hash: row.password_hash } : null;
  }

  /** Redefine a senha e encerra as sessões abertas desse administrador. */
  async setAdminPassword(username: string, passwordHash: string): Promise<void> {
    const row = await this.get('UPDATE admins SET password_hash = $2 WHERE username = $1 RETURNING id', [username, passwordHash]);
    if (row) await this.run('DELETE FROM sessions WHERE admin_id = $1', [row.id]);
  }

  async findAdmin(username: string): Promise<AdminRow | null> {
    const row = await this.get('SELECT id, username, password_hash FROM admins WHERE username = $1', [username]);
    return row ? { id: Number(row.id), username: row.username, password_hash: row.password_hash } : null;
  }

  async createSession(tokenHash: string, adminId: number, csrfToken: string, expiresAt: string): Promise<void> {
    await this.run('INSERT INTO sessions (token_hash, admin_id, csrf_token, expires_at) VALUES ($1, $2, $3, $4)', [tokenHash, adminId, csrfToken, expiresAt]);
  }

  async findSession(tokenHash: string): Promise<SessionRow | null> {
    const row = await this.get(
      `SELECT s.token_hash, s.csrf_token, s.expires_at, a.id AS admin_id, a.username
         FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = $1`,
      [tokenHash]
    );
    return row ? ({ ...row, admin_id: Number(row.admin_id) } as SessionRow) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.run('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  async purgeExpiredSessions(): Promise<void> {
    await this.run('DELETE FROM sessions WHERE expires_at < $1', [nowIso()]);
  }

  // ---- tentativas de login (limitador compartilhado entre instâncias) -------------------

  async loginBlocked(key: string, now = Date.now()): Promise<boolean> {
    const row = await this.get('SELECT COUNT(*)::int AS n FROM login_failures WHERE key = $1 AND at_ms > $2', [key, now - LOGIN_WINDOW_MS]);
    return Number(row!.n) >= LOGIN_MAX_FAILURES;
  }

  async recordLoginFailure(key: string, now = Date.now()): Promise<void> {
    await this.run('INSERT INTO login_failures (key, at_ms) VALUES ($1, $2)', [key, now]);
    // Limpeza oportunista para a tabela não crescer sem limite.
    await this.run('DELETE FROM login_failures WHERE at_ms < $1', [now - LOGIN_WINDOW_MS]);
  }

  async clearLoginFailures(key: string): Promise<void> {
    await this.run('DELETE FROM login_failures WHERE key = $1', [key]);
  }

  // ---- configurações -----------------------------------------------------------------------

  async getSetting<T = any>(key: string): Promise<T | null> {
    const row = await this.get('SELECT value FROM settings WHERE key = $1', [key]);
    return row ? (row.value as T) : null;
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.run(
      'INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      [key, json(value)]
    );
  }

  // ---- dispositivos ------------------------------------------------------------------------

  async createDevice(input: {
    name: string;
    tokenHash: string;
    model?: string | null;
    manufacturer?: string | null;
    androidVersion?: string | null;
    sdkInt?: number | null;
    profileId?: string | null;
  }): Promise<Device> {
    const id = randomUUID();
    const at = nowIso();
    await this.run(
      `INSERT INTO devices (id, name, token_hash, model, manufacturer, android_version, sdk_int, enrolled_at, last_seen_at, profile_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)`,
      [id, input.name, input.tokenHash, input.model ?? null, input.manufacturer ?? null, input.androidVersion ?? null, input.sdkInt ?? null, at, input.profileId ?? null]
    );
    return (await this.getDevice(id))!;
  }

  async getDevice(id: string): Promise<Device | null> {
    return decodeDevice(await this.get('SELECT * FROM devices WHERE id = $1', [id]));
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<Device | null> {
    return decodeDevice(await this.get('SELECT * FROM devices WHERE token_hash = $1 AND retired_at IS NULL', [tokenHash]));
  }

  async listDevices(): Promise<Device[]> {
    const rows = await this.all('SELECT * FROM devices ORDER BY retired_at IS NOT NULL, lower(name)');
    return rows.map((row) => decodeDevice(row)!);
  }

  async renameDevice(id: string, name: string): Promise<void> {
    await this.run('UPDATE devices SET name = $1 WHERE id = $2', [name, id]);
  }

  async setDeviceProfile(id: string, profileId: string | null): Promise<void> {
    await this.run('UPDATE devices SET profile_id = $1 WHERE id = $2', [profileId, id]);
  }

  async setDeviceOverride(id: string, override: Record<string, any>): Promise<void> {
    await this.run('UPDATE devices SET override = $1::jsonb WHERE id = $2', [json(override), id]);
  }

  async recordCheckin(id: string, input: { appliedRevision: string | null; status: Record<string, any>; installedPackages: string[]; installedVersions?: Record<string, number> }): Promise<void> {
    await this.run(
      `UPDATE devices SET applied_revision = COALESCE($1, applied_revision), status = $2::jsonb,
         installed_packages = $3::jsonb, installed_versions = $6::jsonb, last_seen_at = $4 WHERE id = $5`,
      [input.appliedRevision, json(input.status), json(input.installedPackages), nowIso(), id, json(input.installedVersions ?? {})]
    );
  }

  async retireDevice(id: string): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.run('UPDATE devices SET retired_at = $1, token_hash = NULL WHERE id = $2', [nowIso(), id]);
      await tx.run(
        "UPDATE commands SET status = 'failed', result_message = 'device retired', finished_at = $1 WHERE device_id = $2 AND status IN ('pending', 'sent')",
        [nowIso(), id]
      );
    });
  }

  // ---- enrollments --------------------------------------------------------------------------

  async createEnrollment(input: { label: string; tokenHash: string; expiresAt: string; createdBy?: string | null; profileId?: string | null; installAppIds?: string[] }): Promise<Enrollment> {
    const id = randomUUID();
    await this.run(
      'INSERT INTO enrollments (id, label, token_hash, created_at, expires_at, created_by, profile_id, install_app_ids) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)',
      [id, input.label, input.tokenHash, nowIso(), input.expiresAt, input.createdBy ?? null, input.profileId ?? null, json(input.installAppIds ?? [])]
    );
    return (await this.getEnrollment(id))!;
  }

  async getEnrollment(id: string): Promise<Enrollment | null> {
    return decodeEnrollment(await this.get('SELECT * FROM enrollments WHERE id = $1', [id]));
  }

  async findEnrollmentByTokenHash(tokenHash: string): Promise<Enrollment | null> {
    return decodeEnrollment(await this.get('SELECT * FROM enrollments WHERE token_hash = $1', [tokenHash]));
  }

  async listEnrollments(): Promise<Enrollment[]> {
    const rows = await this.all('SELECT * FROM enrollments ORDER BY created_at DESC LIMIT 200');
    return rows.map((row) => decodeEnrollment(row)!);
  }

  /** Marca o token como usado. Devolve false se outra requisição o consumiu antes (corrida) ou se foi revogado. */
  async consumeEnrollment(id: string, deviceId: string, claimHash: string | null = null): Promise<boolean> {
    const changed = await this.run(
      'UPDATE enrollments SET used_at = $1, device_id = $2, claim_hash = $4 WHERE id = $3 AND used_at IS NULL AND revoked_at IS NULL',
      [nowIso(), deviceId, id, claimHash]
    );
    return changed === 1;
  }

  async enrollmentClaimHash(id: string): Promise<string | null> {
    return ((await this.get('SELECT claim_hash FROM enrollments WHERE id = $1', [id]))?.claim_hash as string | null) ?? null;
  }

  /** Troca o token de um dispositivo ativo (o anterior deixa de valer). */
  async rotateDeviceToken(deviceId: string, tokenHash: string): Promise<boolean> {
    return (await this.run('UPDATE devices SET token_hash = $1 WHERE id = $2 AND retired_at IS NULL', [tokenHash, deviceId])) === 1;
  }

  async revokeEnrollment(id: string): Promise<void> {
    await this.run('UPDATE enrollments SET revoked_at = $1 WHERE id = $2 AND used_at IS NULL', [nowIso(), id]);
  }

  // ---- perfis -----------------------------------------------------------------------------------

  async createProfile(input: { name: string; description?: string; policy: Policy; updatedBy?: string | null }): Promise<Profile> {
    const id = randomUUID();
    const at = nowIso();
    await this.run(
      'INSERT INTO profiles (id, name, description, policy, created_at, updated_at, updated_by) VALUES ($1, $2, $3, $4::jsonb, $5, $5, $6)',
      [id, input.name, input.description ?? '', json(input.policy), at, input.updatedBy ?? null]
    );
    return (await this.getProfile(id))!;
  }

  async getProfile(id: string): Promise<Profile | null> {
    return decodeProfile(await this.get('SELECT * FROM profiles WHERE id = $1', [id]));
  }

  async findProfileByName(name: string): Promise<Profile | null> {
    return decodeProfile(await this.get('SELECT * FROM profiles WHERE lower(name) = lower($1)', [name]));
  }

  async listProfiles(): Promise<Profile[]> {
    const rows = await this.all('SELECT * FROM profiles ORDER BY lower(name)');
    return rows.map((row) => decodeProfile(row)!);
  }

  async updateProfile(id: string, input: { name: string; description?: string; policy: Policy; updatedBy?: string | null }): Promise<Profile> {
    await this.run(
      'UPDATE profiles SET name = $1, description = $2, policy = $3::jsonb, updated_at = $4, updated_by = $5 WHERE id = $6',
      [input.name, input.description ?? '', json(input.policy), nowIso(), input.updatedBy ?? null, id]
    );
    return (await this.getProfile(id))!;
  }

  /** Dispositivos ativos (não aposentados) de um perfil. */
  async devicesWithProfile(profileId: string): Promise<Device[]> {
    const rows = await this.all('SELECT * FROM devices WHERE profile_id = $1 AND retired_at IS NULL', [profileId]);
    return rows.map((row) => decodeDevice(row)!);
  }

  /**
   * Exclui o perfil. Enrollments pendentes que apontam para ele são revogados e as demais referências
   * (enrollments usados, dispositivos aposentados) são limpas. Quem chama garante que nenhum dispositivo ativo o usa.
   */
  async deleteProfile(id: string): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.run('UPDATE enrollments SET revoked_at = $1 WHERE profile_id = $2 AND used_at IS NULL AND revoked_at IS NULL', [nowIso(), id]);
      await tx.run('UPDATE enrollments SET profile_id = NULL WHERE profile_id = $1', [id]);
      await tx.run('UPDATE devices SET profile_id = NULL WHERE profile_id = $1', [id]);
      await tx.run('DELETE FROM profiles WHERE id = $1', [id]);
    });
  }

  // ---- catálogo de APKs -----------------------------------------------------------------------------

  async createApp(input: {
    packageName: string;
    label: string;
    versionName?: string | null;
    versionCode?: number | null;
    sha256: string;
    size: number;
    storage: 'blob' | 'external';
    location: string;
    createdBy?: string | null;
  }): Promise<AppEntry> {
    const id = randomUUID();
    await this.run(
      `INSERT INTO apps (id, package_name, label, version_name, version_code, sha256, size, storage, location, created_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, input.packageName, input.label, input.versionName ?? null, input.versionCode ?? null, input.sha256, input.size, input.storage, input.location, nowIso(), input.createdBy ?? null]
    );
    return (await this.getApp(id))!;
  }

  async getApp(id: string): Promise<AppEntry | null> {
    return decodeApp(await this.get('SELECT * FROM apps WHERE id = $1', [id]));
  }

  async listApps(): Promise<AppEntry[]> {
    const rows = await this.all('SELECT * FROM apps ORDER BY package_name, created_at DESC');
    return rows.map((row) => decodeApp(row)!);
  }

  /** Já existe um pedido de instalação deste item do catálogo ainda não concluído para o aparelho? */
  async hasPendingInstall(deviceId: string, appId: string): Promise<boolean> {
    const row = await this.get(
      "SELECT 1 AS found FROM commands WHERE device_id = $1 AND type = 'install_app' AND status IN ('pending', 'sent') AND payload->>'appId' = $2 LIMIT 1",
      [deviceId, appId]
    );
    return Boolean(row);
  }

  async deleteApp(id: string): Promise<void> {
    await this.run('DELETE FROM apps WHERE id = $1', [id]);
  }

  async appBySha256(sha256: string): Promise<AppEntry | null> {
    return decodeApp(await this.get('SELECT * FROM apps WHERE sha256 = $1 ORDER BY created_at DESC LIMIT 1', [sha256]));
  }

  /** Quantas entradas do catálogo usam este arquivo (mesmo local de armazenamento). */
  async countAppsAtLocation(storage: string, location: string): Promise<number> {
    return Number((await this.get('SELECT COUNT(*)::int AS n FROM apps WHERE storage = $1 AND location = $2', [storage, location]))!.n);
  }

  // ---- comandos ---------------------------------------------------------------------------------------

  async createCommand(input: { deviceId: string; type: string; payload?: Record<string, any>; createdBy?: string | null }): Promise<Command> {
    const id = randomUUID();
    await this.run(
      "INSERT INTO commands (id, device_id, type, payload, status, created_by, created_at) VALUES ($1, $2, $3, $4::jsonb, 'pending', $5, $6)",
      [id, input.deviceId, input.type, json(input.payload ?? {}), input.createdBy ?? null, nowIso()]
    );
    return (await this.getCommand(id))!;
  }

  async getCommand(id: string): Promise<Command | null> {
    return decodeCommand(await this.get('SELECT * FROM commands WHERE id = $1', [id]));
  }

  async listCommands(deviceId: string, limit = 100): Promise<Command[]> {
    const rows = await this.all('SELECT * FROM commands WHERE device_id = $1 ORDER BY created_at DESC LIMIT $2', [deviceId, limit]);
    return rows.map((row) => decodeCommand(row)!);
  }

  /** Comandos que o aparelho deve executar agora: novos, mais os entregues há muito tempo sem resultado. */
  async commandsToDeliver(deviceId: string, now = Date.now()): Promise<Command[]> {
    const staleBefore = new Date(now - COMMAND_REDELIVERY_MS).toISOString();
    const rows = await this.all(
      `SELECT * FROM commands WHERE device_id = $1 AND (status = 'pending' OR (status = 'sent' AND sent_at < $2))
         ORDER BY created_at ASC LIMIT 50`,
      [deviceId, staleBefore]
    );
    return rows.map((row) => decodeCommand(row)!);
  }

  async markCommandsSent(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.run("UPDATE commands SET status = 'sent', sent_at = $1 WHERE id = ANY($2::text[]) AND status IN ('pending', 'sent')", [nowIso(), ids]);
  }

  /** Aplica um resultado informado pelo aparelho. Só o dono do comando pode reportá-lo. */
  async recordCommandResult(deviceId: string, commandId: string, succeeded: boolean, message: string): Promise<boolean> {
    const changed = await this.run(
      `UPDATE commands SET status = $1, result_message = $2, finished_at = $3
         WHERE id = $4 AND device_id = $5 AND status IN ('pending', 'sent')`,
      [succeeded ? 'succeeded' : 'failed', String(message ?? '').slice(0, 500), nowIso(), commandId, deviceId]
    );
    return changed === 1;
  }

  // ---- auditoria ------------------------------------------------------------------------------------------

  async addAudit(actor: string | null | undefined, action: string, target?: string | null, detail?: unknown): Promise<void> {
    await this.run('INSERT INTO audit (actor, action, target, detail, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)', [
      actor ?? 'system',
      action,
      target ?? null,
      detail === undefined ? null : json(detail),
      nowIso()
    ]);
  }

  async listAudit(limit = 200): Promise<AuditEntry[]> {
    const rows = await this.all('SELECT * FROM audit ORDER BY id DESC LIMIT $1', [limit]);
    return rows.map((row) => ({ id: Number(row.id), actor: row.actor, action: row.action, target: row.target, detail: row.detail, createdAt: row.created_at }));
  }
}

function decodeDevice(row: Row | null): Device | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    manufacturer: row.manufacturer,
    androidVersion: row.android_version,
    sdkInt: row.sdk_int,
    profileId: row.profile_id ?? null,
    override: row.override ?? {},
    appliedRevision: row.applied_revision,
    status: row.status ?? {},
    installedPackages: row.installed_packages ?? [],
    installedVersions: row.installed_versions ?? {},
    enrolledAt: row.enrolled_at,
    lastSeenAt: row.last_seen_at,
    retiredAt: row.retired_at
  };
}

function decodeEnrollment(row: Row | null): Enrollment | null {
  if (!row) return null;
  let status: Enrollment['status'] = 'active';
  if (row.used_at) status = 'used';
  else if (row.revoked_at) status = 'revoked';
  else if (Date.parse(row.expires_at) < Date.now()) status = 'expired';
  return {
    id: row.id,
    label: row.label,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    deviceId: row.device_id,
    profileId: row.profile_id ?? null,
    installAppIds: Array.isArray(row.install_app_ids) ? row.install_app_ids.map(String) : [],
    status
  };
}

function decodeProfile(row: Row | null): Profile | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    policy: row.policy,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by
  };
}

function decodeApp(row: Row | null): AppEntry | null {
  if (!row) return null;
  return {
    id: row.id,
    packageName: row.package_name,
    label: row.label,
    versionName: row.version_name,
    versionCode: row.version_code === null ? null : Number(row.version_code),
    sha256: row.sha256,
    size: Number(row.size),
    storage: row.storage,
    location: row.location,
    createdAt: row.created_at
  };
}

function decodeCommand(row: Row | null): Command | null {
  if (!row) return null;
  return {
    id: row.id,
    deviceId: row.device_id,
    type: row.type,
    payload: row.payload ?? {},
    status: row.status,
    resultMessage: row.result_message,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    finishedAt: row.finished_at
  };
}

/** Store pronto para uso: garante o esquema (uma vez por instância) e usa a conexão do pool. */
export async function store(): Promise<Store> {
  await ensureSchema();
  return new Store(getDb());
}
