import { vi } from 'vitest';
import { generateSigningKeyPem, loadSigningKey, publicKeyBase64 } from '@/lib/signing';
import { setDbForTests } from '@/lib/db';
import { createTestDb } from './pglite';

type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;
type RouteModule = Record<string, Handler>;

/** Tabela de rotas: o mesmo mapeamento que o Next faz a partir de app/api/**. */
const ROUTES: Array<[string, () => Promise<RouteModule>]> = [
  ['/api/auth/login', () => import('@/app/api/auth/login/route') as any],
  ['/api/auth/logout', () => import('@/app/api/auth/logout/route') as any],
  ['/api/auth/me', () => import('@/app/api/auth/me/route') as any],
  ['/api/setup', () => import('@/app/api/setup/route') as any],
  ['/api/policy', () => import('@/app/api/policy/route') as any],
  ['/api/summary', () => import('@/app/api/summary/route') as any],
  ['/api/profiles', () => import('@/app/api/profiles/route') as any],
  ['/api/profiles/:id', () => import('@/app/api/profiles/[id]/route') as any],
  ['/api/settings/dpc-release', () => import('@/app/api/settings/dpc-release/route') as any],
  ['/api/enrollments', () => import('@/app/api/enrollments/route') as any],
  ['/api/enrollments/:id', () => import('@/app/api/enrollments/[id]/route') as any],
  ['/api/devices', () => import('@/app/api/devices/route') as any],
  ['/api/devices/:id', () => import('@/app/api/devices/[id]/route') as any],
  ['/api/devices/:id/profile', () => import('@/app/api/devices/[id]/profile/route') as any],
  ['/api/devices/:id/override', () => import('@/app/api/devices/[id]/override/route') as any],
  ['/api/devices/:id/commands', () => import('@/app/api/devices/[id]/commands/route') as any],
  ['/api/apps', () => import('@/app/api/apps/route') as any],
  ['/api/apps/upload', () => import('@/app/api/apps/upload/route') as any],
  ['/api/apps/:id/deploy', () => import('@/app/api/apps/[id]/deploy/route') as any],
  ['/api/apps/:id', () => import('@/app/api/apps/[id]/route') as any],
  ['/api/audit', () => import('@/app/api/audit/route') as any],
  ['/api/healthz', () => import('@/app/api/healthz/route') as any],
  ['/api/v1/enroll', () => import('@/app/api/v1/enroll/route') as any],
  ['/api/v1/checkin', () => import('@/app/api/v1/checkin/route') as any],
  ['/api/v1/apks/:sha256', () => import('@/app/api/v1/apks/[sha256]/route') as any],
  ['/api/v1/app-update/:versionCode', () => import('@/app/api/v1/app-update/[versionCode]/route') as any]
];

function matchRoute(pathname: string) {
  for (const [pattern, load] of ROUTES) {
    const names: string[] = [];
    const source = pattern
      .split('/')
      .map((segment) => {
        if (segment.startsWith(':')) {
          names.push(segment.slice(1));
          return '([^/]+)';
        }
        return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    const found = new RegExp(`^${source}$`).exec(pathname);
    if (found) return { load, params: Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(found[i + 1])])) };
  }
  return null;
}

export type CallOptions = { body?: unknown; rawBody?: string; headers?: Record<string, string>; auth?: boolean; ip?: string; https?: boolean };
export type CallResult = { status: number; data: any; headers: Headers; response: Response };

/** Cliente de teste: guarda o cookie de sessão e o token CSRF como um navegador faria. */
export class Client {
  cookie = '';
  csrf = '';

  async call(method: string, path: string, options: CallOptions = {}): Promise<CallResult> {
    const url = new URL(path, 'http://dpc.test');
    const matched = matchRoute(url.pathname);
    if (!matched) throw new Error(`no route for ${url.pathname}`);
    const mod = await matched.load();
    const handler = mod[method];
    if (!handler) return { status: 405, data: null, headers: new Headers(), response: new Response(null, { status: 405 }) };
    const headers: Record<string, string> = { ...(options.headers ?? {}), 'x-forwarded-for': options.ip ?? '10.0.0.1' };
    if (this.cookie) headers.cookie = this.cookie;
    if (options.auth !== false && this.csrf && method !== 'GET' && !('x-csrf-token' in headers)) headers['x-csrf-token'] = this.csrf;
    if (options.https) headers['x-forwarded-proto'] = 'https';
    let body: string | undefined;
    if (options.rawBody !== undefined) body = options.rawBody;
    else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers['content-type'] = 'application/json';
    }
    const request = new Request(url, { method, headers, body });
    const response = await handler(request, { params: Promise.resolve(matched.params) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      this.cookie = /=\s*$/.test(pair) ? '' : pair;
    }
    const text = await response.clone().text();
    let data: any = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* não é JSON */
    }
    return { status: response.status, data, headers: response.headers, response };
  }

  /** Chamada sem cookie nem CSRF (um aparelho). */
  device(method: string, path: string, token: string | null, options: CallOptions = {}) {
    const anonymous = new Client();
    return anonymous.call(method, path, { ...options, headers: { ...(options.headers ?? {}), ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  }
}

export type TestEnv = { client: Client; publicKey: string; close: () => Promise<void> };

/** Prepara banco em memória, chave de assinatura e variáveis de ambiente. */
export async function setupEnv(extra: Record<string, string> = {}): Promise<TestEnv> {
  const pem = generateSigningKeyPem();
  const db = await createTestDb();
  setDbForTests(db);
  const previous: Record<string, string | undefined> = {};
  const values: Record<string, string> = {
    POLICY_SIGNING_KEY: pem,
    SETUP_TOKEN: 'token-de-setup-de-teste',
    PUBLIC_URL: 'https://dpc.example.com',
    ...extra
  };
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  return {
    client: new Client(),
    publicKey: publicKeyBase64(loadSigningKey(pem)),
    async close() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      setDbForTests(null);
      await db.close();
      vi.unstubAllGlobals();
    }
  };
}
