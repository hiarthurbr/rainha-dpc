import { config } from '@/lib/config';
import { HttpError, parseCookies } from '@/lib/http';
import { sha256Hex } from '@/lib/security';
import type { Device, Store } from '@/lib/store';

export const SESSION_COOKIE = 'dpc_session';

export type AdminSession = { id: number; username: string; csrfToken: string; tokenHash: string };

function requestProtocol(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-proto');
  return (forwarded ? forwarded.split(',')[0].trim() : new URL(req.url).protocol.replace(':', '')).toLowerCase();
}

export function requestOrigin(req: Request): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
  return `${requestProtocol(req)}://${host}`;
}

/** Cookie de sessão: HttpOnly, SameSite=Strict e Secure sempre que a requisição chegou por HTTPS. */
export function sessionCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const attributes = [`${SESSION_COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (requestProtocol(req) === 'https') attributes.push('Secure');
  return attributes.join('; ');
}

/**
 * Autentica o administrador pelo cookie de sessão. Em requisições que alteram dados exige também o token CSRF
 * e, quando o navegador envia Origin, que ele seja o mesmo host (defesa extra além de SameSite=Strict).
 */
export async function authAdmin(req: Request, s: Store, mutating: boolean): Promise<AdminSession> {
  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE];
  if (!token) throw new HttpError(401, 'sign in required');
  const tokenHash = sha256Hex(token);
  const session = await s.findSession(tokenHash);
  if (!session || Date.parse(session.expires_at) < Date.now()) throw new HttpError(401, 'session expired, sign in again');
  if (mutating) {
    checkOrigin(req);
    if (req.headers.get('x-csrf-token') !== session.csrf_token) throw new HttpError(403, 'invalid CSRF token, reload the page');
  }
  return { id: session.admin_id, username: session.username, csrfToken: session.csrf_token, tokenHash };
}

export function checkOrigin(req: Request): void {
  const origin = req.headers.get('origin');
  if (!origin) return;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, 'cross-origin request rejected');
  }
  if (originHost !== host) throw new HttpError(403, 'cross-origin request rejected');
}

export async function authDevice(req: Request, s: Store): Promise<Device> {
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(req.headers.get('authorization') ?? '');
  if (!match) throw new HttpError(401, 'device token required');
  const device = await s.findDeviceByTokenHash(sha256Hex(match[1]));
  if (!device) throw new HttpError(401, 'unknown or retired device');
  return device;
}

export function sessionLifetimeSeconds(): number {
  return Math.round(config.sessionHours * 3600);
}
