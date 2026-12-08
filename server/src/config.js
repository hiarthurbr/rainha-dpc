import { join, resolve } from 'node:path';

/** Reads server configuration from environment variables. See README for the full list. */
export function loadConfig(env = process.env, cwd = process.cwd()) {
  const dataDir = resolve(cwd, env.DATA_DIR || './data');
  const tlsCert = env.TLS_CERT_FILE || '';
  const tlsKey = env.TLS_KEY_FILE || '';
  if (Boolean(tlsCert) !== Boolean(tlsKey)) {
    throw new Error('TLS_CERT_FILE and TLS_KEY_FILE must be set together.');
  }
  return {
    host: env.HOST || '0.0.0.0',
    port: Number(env.PORT || 8080),
    dataDir,
    dbFile: env.DATABASE_FILE || join(dataDir, 'dpc.sqlite'),
    apkDir: join(dataDir, 'apks'),
    signingKeyFile: env.POLICY_SIGNING_KEY_FILE || join(dataDir, 'policy-signing-key.pem'),
    // Public HTTPS base URL of this server, written into enrollment QR codes.
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    tlsCert: tlsCert ? resolve(cwd, tlsCert) : '',
    tlsKey: tlsKey ? resolve(cwd, tlsKey) : '',
    secureCookies: env.SECURE_COOKIES !== 'false',
    maxApkBytes: Number(env.MAX_APK_BYTES || 300 * 1024 * 1024),
    sessionHours: Number(env.SESSION_HOURS || 8)
  };
}
