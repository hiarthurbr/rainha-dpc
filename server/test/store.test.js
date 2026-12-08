import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';

test('a database created before profiles existed is migrated without losing data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dpc-store-'));
  const file = join(dir, 'old.sqlite');
  try {
    // The schema of the first release: no profile_id column on devices or enrollments.
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT UNIQUE, model TEXT, manufacturer TEXT,
        android_version TEXT, sdk_int INTEGER, override_json TEXT NOT NULL DEFAULT '{}', applied_revision TEXT,
        status_json TEXT NOT NULL DEFAULT '{}', installed_packages_json TEXT NOT NULL DEFAULT '[]',
        enrolled_at TEXT NOT NULL, last_seen_at TEXT, retired_at TEXT
      );
      CREATE TABLE enrollments (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL, used_at TEXT, device_id TEXT, created_by TEXT, revoked_at TEXT
      );
      INSERT INTO devices (id, name, enrolled_at) VALUES ('d1', 'Caixa antigo', '2026-01-01T00:00:00.000Z');
    `);
    old.close();

    const store = new Store(file);
    const device = store.getDevice('d1');
    assert.equal(device.name, 'Caixa antigo');
    assert.equal(device.profileId, null, 'existing devices follow the global policy');

    const profile = store.createProfile({ name: 'Novo', policy: {} });
    store.setDeviceProfile('d1', profile.id);
    assert.equal(store.getDevice('d1').profileId, profile.id);
    store.close();

    // Opening it again must not try to add the columns twice.
    const again = new Store(file);
    assert.equal(again.getDevice('d1').profileId, profile.id);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
