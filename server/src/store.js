import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  model TEXT,
  manufacturer TEXT,
  android_version TEXT,
  sdk_int INTEGER,
  override_json TEXT NOT NULL DEFAULT '{}',
  applied_revision TEXT,
  status_json TEXT NOT NULL DEFAULT '{}',
  installed_packages_json TEXT NOT NULL DEFAULT '[]',
  enrolled_at TEXT NOT NULL,
  last_seen_at TEXT,
  retired_at TEXT
);
CREATE TABLE IF NOT EXISTS enrollments (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  device_id TEXT,
  created_by TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  policy_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  package_name TEXT NOT NULL,
  label TEXT NOT NULL,
  version_name TEXT,
  version_code INTEGER,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT
);
CREATE INDEX IF NOT EXISTS apps_package ON apps(package_name);
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  result_message TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS commands_device ON commands(device_id, status);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
`;

/** How long a command sits in "sent" before it is handed to the device again (device may have crashed). */
export const COMMAND_REDELIVERY_MS = 10 * 60 * 1000;

const nowIso = () => new Date().toISOString();

/** Thin synchronous data layer over node:sqlite. All JSON columns are parsed/serialized here. */
export class Store {
  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    this.#migrate();
  }

  /** Adds columns introduced after the first release. Safe to run on every start. */
  #migrate() {
    const addColumn = (table, column, definition) => {
      const columns = this.#all(`PRAGMA table_info(${table})`).map((row) => row.name);
      if (!columns.includes(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    };
    // A null profile means "use the global policy".
    addColumn('devices', 'profile_id', 'TEXT');
    addColumn('enrollments', 'profile_id', 'TEXT');
  }

  close() {
    this.db.close();
  }

  #get(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  #all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  #run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // ---- admins & sessions -------------------------------------------------

  adminCount() {
    return this.#get('SELECT COUNT(*) AS n FROM admins').n;
  }

  createAdmin(username, passwordHash) {
    this.#run('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)', username, passwordHash, nowIso());
    return this.findAdmin(username);
  }

  findAdmin(username) {
    return this.#get('SELECT id, username, password_hash FROM admins WHERE username = ?', username);
  }

  createSession(tokenHash, adminId, csrfToken, expiresAt) {
    this.#run('INSERT INTO sessions (token_hash, admin_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)', tokenHash, adminId, csrfToken, expiresAt);
  }

  findSession(tokenHash) {
    return this.#get(
      `SELECT s.token_hash, s.csrf_token, s.expires_at, a.id AS admin_id, a.username
         FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ?`,
      tokenHash
    );
  }

  deleteSession(tokenHash) {
    this.#run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
  }

  purgeExpiredSessions() {
    this.#run('DELETE FROM sessions WHERE expires_at < ?', nowIso());
  }

  // ---- settings (global policy, DPC release info) ------------------------

  getSetting(key) {
    const row = this.#get('SELECT value FROM settings WHERE key = ?', key);
    return row ? JSON.parse(row.value) : null;
  }

  setSetting(key, value) {
    this.#run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value)
    );
  }

  // ---- devices -------------------------------------------------------------

  createDevice({ name, tokenHash, model, manufacturer, androidVersion, sdkInt, profileId }) {
    const id = randomUUID();
    this.#run(
      `INSERT INTO devices (id, name, token_hash, model, manufacturer, android_version, sdk_int, enrolled_at, last_seen_at, profile_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, name, tokenHash, model ?? null, manufacturer ?? null, androidVersion ?? null, sdkInt ?? null, nowIso(), nowIso(),
      profileId ?? null
    );
    return this.getDevice(id);
  }

  getDevice(id) {
    return this.#decodeDevice(this.#get('SELECT * FROM devices WHERE id = ?', id));
  }

  findDeviceByTokenHash(tokenHash) {
    return this.#decodeDevice(
      this.#get('SELECT * FROM devices WHERE token_hash = ? AND retired_at IS NULL', tokenHash)
    );
  }

  listDevices() {
    return this.#all('SELECT * FROM devices ORDER BY retired_at IS NOT NULL, name COLLATE NOCASE').map((row) => this.#decodeDevice(row));
  }

  renameDevice(id, name) {
    this.#run('UPDATE devices SET name = ? WHERE id = ?', name, id);
  }

  setDeviceProfile(id, profileId) {
    this.#run('UPDATE devices SET profile_id = ? WHERE id = ?', profileId ?? null, id);
  }

  setDeviceOverride(id, override) {
    this.#run('UPDATE devices SET override_json = ? WHERE id = ?', JSON.stringify(override), id);
  }

  recordCheckin(id, { appliedRevision, status, installedPackages }) {
    this.#run(
      `UPDATE devices SET applied_revision = COALESCE(?, applied_revision), status_json = ?,
         installed_packages_json = ?, last_seen_at = ? WHERE id = ?`,
      appliedRevision ?? null,
      JSON.stringify(status ?? {}),
      JSON.stringify(installedPackages ?? []),
      nowIso(),
      id
    );
  }

  retireDevice(id) {
    this.transaction(() => {
      this.#run('UPDATE devices SET retired_at = ?, token_hash = NULL WHERE id = ?', nowIso(), id);
      this.#run("UPDATE commands SET status = 'failed', result_message = 'device retired', finished_at = ? WHERE device_id = ? AND status IN ('pending', 'sent')", nowIso(), id);
    });
  }

  #decodeDevice(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      model: row.model,
      manufacturer: row.manufacturer,
      androidVersion: row.android_version,
      sdkInt: row.sdk_int,
      profileId: row.profile_id ?? null,
      override: JSON.parse(row.override_json),
      appliedRevision: row.applied_revision,
      status: JSON.parse(row.status_json),
      installedPackages: JSON.parse(row.installed_packages_json),
      enrolledAt: row.enrolled_at,
      lastSeenAt: row.last_seen_at,
      retiredAt: row.retired_at
    };
  }

  // ---- enrollments -----------------------------------------------------------

  createEnrollment({ label, tokenHash, expiresAt, createdBy, profileId }) {
    const id = randomUUID();
    this.#run(
      'INSERT INTO enrollments (id, label, token_hash, created_at, expires_at, created_by, profile_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, label, tokenHash, nowIso(), expiresAt, createdBy ?? null, profileId ?? null
    );
    return this.getEnrollment(id);
  }

  getEnrollment(id) {
    return this.#decodeEnrollment(this.#get('SELECT * FROM enrollments WHERE id = ?', id));
  }

  findEnrollmentByTokenHash(tokenHash) {
    return this.#get('SELECT * FROM enrollments WHERE token_hash = ?', tokenHash);
  }

  listEnrollments() {
    return this.#all('SELECT * FROM enrollments ORDER BY created_at DESC LIMIT 200').map((row) => this.#decodeEnrollment(row));
  }

  consumeEnrollment(id, deviceId) {
    const result = this.#run(
      'UPDATE enrollments SET used_at = ?, device_id = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL',
      nowIso(), deviceId, id
    );
    return result.changes === 1;
  }

  revokeEnrollment(id) {
    this.#run('UPDATE enrollments SET revoked_at = ? WHERE id = ? AND used_at IS NULL', nowIso(), id);
  }

  #decodeEnrollment(row) {
    if (!row) return null;
    const now = Date.now();
    let status = 'active';
    if (row.used_at) status = 'used';
    else if (row.revoked_at) status = 'revoked';
    else if (Date.parse(row.expires_at) < now) status = 'expired';
    return {
      id: row.id,
      label: row.label,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      usedAt: row.used_at,
      deviceId: row.device_id,
      profileId: row.profile_id ?? null,
      status
    };
  }

  // ---- profiles (named, reusable policies) ----------------------------------------

  createProfile({ name, description, policy, updatedBy }) {
    const id = randomUUID();
    const at = nowIso();
    this.#run(
      `INSERT INTO profiles (id, name, description, policy_json, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, name, description ?? '', JSON.stringify(policy), at, at, updatedBy ?? null
    );
    return this.getProfile(id);
  }

  getProfile(id) {
    return this.#decodeProfile(this.#get('SELECT * FROM profiles WHERE id = ?', id));
  }

  findProfileByName(name) {
    return this.#decodeProfile(this.#get('SELECT * FROM profiles WHERE name = ?', name));
  }

  listProfiles() {
    return this.#all('SELECT * FROM profiles ORDER BY name COLLATE NOCASE').map((row) => this.#decodeProfile(row));
  }

  updateProfile(id, { name, description, policy, updatedBy }) {
    this.#run(
      'UPDATE profiles SET name = ?, description = ?, policy_json = ?, updated_at = ?, updated_by = ? WHERE id = ?',
      name, description ?? '', JSON.stringify(policy), nowIso(), updatedBy ?? null, id
    );
    return this.getProfile(id);
  }

  /** Devices (retired ones excluded) currently assigned to a profile. */
  devicesWithProfile(profileId) {
    return this.#all('SELECT * FROM devices WHERE profile_id = ? AND retired_at IS NULL', profileId)
      .map((row) => this.#decodeDevice(row));
  }

  /**
   * Deletes a profile. Pending enrollments that point at it are revoked, and leftover references
   * (used enrollments, retired devices) are cleared. The caller must have checked that no live device uses it.
   */
  deleteProfile(id) {
    this.transaction(() => {
      this.#run('UPDATE enrollments SET revoked_at = ? WHERE profile_id = ? AND used_at IS NULL AND revoked_at IS NULL', nowIso(), id);
      this.#run('UPDATE enrollments SET profile_id = NULL WHERE profile_id = ?', id);
      this.#run('UPDATE devices SET profile_id = NULL WHERE profile_id = ?', id);
      this.#run('DELETE FROM profiles WHERE id = ?', id);
    });
  }

  #decodeProfile(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      policy: JSON.parse(row.policy_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    };
  }

  // ---- apps (APK catalog) --------------------------------------------------------

  createApp({ packageName, label, versionName, versionCode, sha256, size, createdBy }) {
    const id = randomUUID();
    this.#run(
      `INSERT INTO apps (id, package_name, label, version_name, version_code, sha256, size, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, packageName, label, versionName ?? null, versionCode ?? null, sha256, size, nowIso(), createdBy ?? null
    );
    return this.getApp(id);
  }

  getApp(id) {
    return this.#decodeApp(this.#get('SELECT * FROM apps WHERE id = ?', id));
  }

  listApps() {
    return this.#all('SELECT * FROM apps ORDER BY package_name, created_at DESC').map((row) => this.#decodeApp(row));
  }

  deleteApp(id) {
    this.#run('DELETE FROM apps WHERE id = ?', id);
  }

  appBySha256(sha256) {
    return this.#decodeApp(this.#get('SELECT * FROM apps WHERE sha256 = ? LIMIT 1', sha256));
  }

  #decodeApp(row) {
    if (!row) return null;
    return {
      id: row.id,
      packageName: row.package_name,
      label: row.label,
      versionName: row.version_name,
      versionCode: row.version_code,
      sha256: row.sha256,
      size: row.size,
      createdAt: row.created_at
    };
  }

  // ---- commands ---------------------------------------------------------------------

  createCommand({ deviceId, type, payload, createdBy }) {
    const id = randomUUID();
    this.#run(
      `INSERT INTO commands (id, device_id, type, payload_json, status, created_by, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      id, deviceId, type, JSON.stringify(payload ?? {}), createdBy ?? null, nowIso()
    );
    return this.getCommand(id);
  }

  getCommand(id) {
    return this.#decodeCommand(this.#get('SELECT * FROM commands WHERE id = ?', id));
  }

  listCommands(deviceId, limit = 100) {
    return this.#all('SELECT * FROM commands WHERE device_id = ? ORDER BY created_at DESC LIMIT ?', deviceId, limit)
      .map((row) => this.#decodeCommand(row));
  }

  /** Commands the device should execute now: new ones, plus ones delivered long ago with no result. */
  commandsToDeliver(deviceId, now = Date.now()) {
    const staleBefore = new Date(now - COMMAND_REDELIVERY_MS).toISOString();
    return this.#all(
      `SELECT * FROM commands WHERE device_id = ? AND (status = 'pending' OR (status = 'sent' AND sent_at < ?))
         ORDER BY created_at ASC LIMIT 50`,
      deviceId, staleBefore
    ).map((row) => this.#decodeCommand(row));
  }

  markCommandsSent(ids) {
    const at = nowIso();
    this.transaction(() => {
      for (const id of ids) {
        this.#run("UPDATE commands SET status = 'sent', sent_at = ? WHERE id = ? AND status IN ('pending', 'sent')", at, id);
      }
    });
  }

  /** Applies a result reported by the device. Only the device that owns the command may report it. */
  recordCommandResult(deviceId, commandId, succeeded, message) {
    const result = this.#run(
      `UPDATE commands SET status = ?, result_message = ?, finished_at = ?
         WHERE id = ? AND device_id = ? AND status IN ('pending', 'sent')`,
      succeeded ? 'succeeded' : 'failed', String(message ?? '').slice(0, 500), nowIso(), commandId, deviceId
    );
    return result.changes === 1;
  }

  #decodeCommand(row) {
    if (!row) return null;
    return {
      id: row.id,
      deviceId: row.device_id,
      type: row.type,
      payload: JSON.parse(row.payload_json),
      status: row.status,
      resultMessage: row.result_message,
      createdAt: row.created_at,
      sentAt: row.sent_at,
      finishedAt: row.finished_at
    };
  }

  // ---- audit -----------------------------------------------------------------------

  addAudit(actor, action, target, detail) {
    this.#run(
      'INSERT INTO audit (actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      actor ?? 'system', action, target ?? null, detail === undefined ? null : JSON.stringify(detail), nowIso()
    );
  }

  listAudit(limit = 200) {
    return this.#all('SELECT * FROM audit ORDER BY id DESC LIMIT ?', limit).map((row) => ({
      id: row.id,
      actor: row.actor,
      action: row.action,
      target: row.target,
      detail: row.detail ? JSON.parse(row.detail) : null,
      createdAt: row.created_at
    }));
  }
}
