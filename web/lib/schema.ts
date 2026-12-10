import { getDb, type Db } from '@/lib/db';

/**
 * Esquema do Postgres. Datas são texto ISO-8601 em UTC (ordenam corretamente como texto) e colunas JSON são JSONB.
 * Todas as instruções são idempotentes; o esquema é aplicado sozinho na primeira requisição de cada instância.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS admins (
     id BIGSERIAL PRIMARY KEY,
     username TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     admin_id BIGINT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
     csrf_token TEXT NOT NULL,
     expires_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value JSONB NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS profiles (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     policy JSONB NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     updated_by TEXT
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS profiles_name_unique ON profiles (lower(name))`,
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     token_hash TEXT UNIQUE,
     model TEXT,
     manufacturer TEXT,
     android_version TEXT,
     sdk_int INTEGER,
     profile_id TEXT,
     override JSONB NOT NULL DEFAULT '{}'::jsonb,
     applied_revision TEXT,
     status JSONB NOT NULL DEFAULT '{}'::jsonb,
     installed_packages JSONB NOT NULL DEFAULT '[]'::jsonb,
     enrolled_at TEXT NOT NULL,
     last_seen_at TEXT,
     retired_at TEXT
   )`,
  // Versão (versionCode) de cada pacote visível informada pelo aparelho no check-in: base das atualizações e rollbacks.
  `ALTER TABLE devices ADD COLUMN IF NOT EXISTS installed_versions JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE TABLE IF NOT EXISTS enrollments (
     id TEXT PRIMARY KEY,
     label TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     used_at TEXT,
     device_id TEXT,
     created_by TEXT,
     revoked_at TEXT,
     profile_id TEXT
   )`,
  // Prova de posse do aparelho que usou o token: permite repetir o enroll se a resposta se perder.
  `ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS claim_hash TEXT`,
  // Apps do catálogo que o servidor manda instalar assim que o aparelho se inscreve com este token.
  `ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS install_app_ids JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `CREATE TABLE IF NOT EXISTS apps (
     id TEXT PRIMARY KEY,
     package_name TEXT NOT NULL,
     label TEXT NOT NULL,
     version_name TEXT,
     version_code BIGINT,
     sha256 TEXT NOT NULL,
     size BIGINT NOT NULL,
     storage TEXT NOT NULL,
     location TEXT NOT NULL,
     created_at TEXT NOT NULL,
     created_by TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS apps_package ON apps (package_name)`,
  `CREATE INDEX IF NOT EXISTS apps_sha256 ON apps (sha256)`,
  `CREATE TABLE IF NOT EXISTS commands (
     id TEXT PRIMARY KEY,
     device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
     type TEXT NOT NULL,
     payload JSONB NOT NULL,
     status TEXT NOT NULL,
     result_message TEXT,
     created_by TEXT,
     created_at TEXT NOT NULL,
     sent_at TEXT,
     finished_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS commands_device ON commands (device_id, status)`,
  `CREATE TABLE IF NOT EXISTS audit (
     id BIGSERIAL PRIMARY KEY,
     actor TEXT,
     action TEXT NOT NULL,
     target TEXT,
     detail JSONB,
     created_at TEXT NOT NULL
   )`,
  // Falhas de login ficam no banco porque em funções serverless a memória não é compartilhada entre instâncias.
  `CREATE TABLE IF NOT EXISTS login_failures (
     key TEXT NOT NULL,
     at_ms BIGINT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures (key, at_ms)`
];

export async function applySchema(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    // Várias instâncias frias podem chegar juntas; o lock evita que o DDL concorra.
    await tx.query('SELECT pg_advisory_xact_lock(7270021)');
    for (const statement of STATEMENTS) await tx.query(statement);
  });
}

type Globals = typeof globalThis & { __dpcSchema?: Promise<void> };

/** Garante o esquema uma vez por instância. Em caso de falha, tenta de novo na próxima requisição. */
export function ensureSchema(): Promise<void> {
  const globals = globalThis as Globals;
  if (!globals.__dpcSchema) {
    globals.__dpcSchema = applySchema(getDb()).catch((error) => {
      globals.__dpcSchema = undefined;
      throw error;
    });
  }
  return globals.__dpcSchema;
}
