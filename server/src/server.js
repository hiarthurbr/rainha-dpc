import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { dirname } from 'node:path';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { Store } from './store.js';
import { loadSigningKey } from './signing.js';

/** Starts the HTTP(S) server. Refuses to start without a policy signing key so devices can always verify policies. */
export function startServer(env = process.env) {
  const config = loadConfig(env);
  mkdirSync(dirname(config.dbFile), { recursive: true });

  if (!existsSync(config.signingKeyFile)) {
    throw new Error(
      `Policy signing key not found at ${config.signingKeyFile}. Run "npm run gen-keys" first (see README).`
    );
  }
  const signingKey = loadSigningKey(readFileSync(config.signingKeyFile, 'utf8'));
  const store = new Store(config.dbFile);
  const handler = createApp({ store, config, signingKey });

  const useTls = Boolean(config.tlsCert && config.tlsKey);
  const server = useTls
    ? createHttpsServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, handler)
    : createHttpServer(handler);
  // Keep uploads and slow device connections from tying up sockets forever.
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 30 * 1000;

  server.listen(config.port, config.host, () => {
    const scheme = useTls ? 'https' : 'http';
    console.log(`Rainha DPC server listening on ${scheme}://${config.host}:${config.port}`);
    if (!config.publicUrl) {
      console.warn('PUBLIC_URL is not set: enrollment QR codes will need the server URL configured in the dashboard.');
    }
    if (!useTls) {
      console.warn('Serving plain HTTP. Put a TLS reverse proxy in front or set TLS_CERT_FILE/TLS_KEY_FILE.');
    }
  });

  const shutdown = () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return { server, store, config };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    startServer();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
