import { ValidationError } from '@/lib/policy';
import { ensureSchema } from '@/lib/schema';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

/** Lê o corpo JSON. Corpo vazio vira {}. */
export async function readJson(req: Request, maxBytes = 1024 * 1024): Promise<any> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'request body too large');
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'request body must be valid JSON');
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // Valor de cookie malformado: ignora.
    }
  }
  return out;
}

export type RouteContext<P extends Record<string, string> = Record<string, string>> = {
  req: Request;
  url: URL;
  params: P;
};

type NextCtx = { params?: Promise<Record<string, string>> | Record<string, string> };

/**
 * Envolve um handler de rota: garante o esquema do banco, resolve os params (Promise no Next 16) e converte
 * erros em respostas JSON `{ error, details? }`, o formato que o app Android já lê.
 */
export function route<P extends Record<string, string> = Record<string, string>>(handler: (ctx: RouteContext<P>) => Promise<Response>) {
  return async (req: Request, next?: NextCtx): Promise<Response> => {
    try {
      await ensureSchema();
      const params = ((await next?.params) ?? {}) as P;
      return await handler({ req, url: new URL(req.url), params });
    } catch (error) {
      return errorResponse(error, req);
    }
  };
}

export function errorResponse(error: unknown, req?: Request): Response {
  if (error instanceof ValidationError) return json(errorBody(error.message, error.errors), 400);
  if (error instanceof HttpError) return json(errorBody(error.message, error.details), error.status);
  console.error(`[${new Date().toISOString()}] ${req?.method ?? ''} ${req?.url ?? ''}:`, error);
  return json({ error: 'internal server error' }, 500);
}

function errorBody(message: string, details?: unknown) {
  return details === undefined ? { error: message } : { error: message, details };
}

/** IP do cliente. Na Vercel, x-forwarded-for é definido pela borda (não pelo cliente). */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return req.headers.get('x-real-ip') ?? 'unknown';
}

export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed === '' ? null : trimmed;
}
