import { createHash } from 'node:crypto';
import { del, get } from '@vercel/blob';
import { config } from '@/lib/config';
import { HttpError } from '@/lib/http';

export const SHA256_RE = /^[a-f0-9]{64}$/;
/** Pasta (prefixo) onde o painel envia APKs ao Vercel Blob. */
export const BLOB_PREFIX = 'apks/';

export type HashedFile = { sha256: string; size: number };

/**
 * Calcula SHA-256 e tamanho em streaming, sem carregar o arquivo na memória. Aceita só arquivos zip
 * (um APK é um zip) e respeita o limite de tamanho.
 */
export async function hashStream(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<HashedFile> {
  const hash = createHash('sha256');
  const reader = stream.getReader();
  let size = 0;
  let head = Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new HttpError(413, `APK is larger than ${maxBytes} bytes`);
      if (head.length < 4) head = Buffer.concat([head, Buffer.from(value.subarray(0, 4 - head.length))]);
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  const isZip = head.length === 4 && head[0] === 0x50 && head[1] === 0x4b;
  if (size === 0 || !isZip) throw new HttpError(400, 'the file is not an APK');
  return { sha256: hash.digest('hex'), size };
}

/** Recusa URLs que não sejam HTTPS ou que apontem para o próprio servidor/IP literal (evita SSRF trivial). */
export function assertSafeExternalUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'url is not valid');
  }
  if (url.protocol !== 'https:') throw new HttpError(400, 'url must use https');
  const host = url.hostname.toLowerCase();
  const literalIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local') || literalIp) {
    throw new HttpError(400, 'url must point to a public host name');
  }
  return url;
}

/** Baixa e confere um APK hospedado fora (ex.: release do GitHub). O aparelho o baixará direto de lá. */
export async function hashExternal(url: string, maxBytes: number): Promise<HashedFile> {
  assertSafeExternalUrl(url);
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(55_000) });
  if (!response.ok || !response.body) throw new HttpError(400, `could not download the APK (HTTP ${response.status})`);
  const final = new URL(response.url || url);
  if (final.protocol !== 'https:') throw new HttpError(400, 'the download was redirected to a non-https URL');
  return hashStream(response.body, maxBytes);
}

/** Confere um APK enviado ao Vercel Blob (privado) e devolve seu hash e tamanho. */
/**
 * Lê um arquivo do Blob tentando o modo de acesso configurado e, se falhar ou não achar, o outro. Assim o painel
 * funciona com store público ou privado mesmo sem BLOB_ACCESS.
 */
export async function getBlob(pathname: string) {
  const first = config.blobAccess;
  let failure: unknown;
  for (const access of [first, first === 'private' ? 'public' : 'private'] as const) {
    try {
      const result = await get(pathname, { access, useCache: false });
      if (result) return result;
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
  return null;
}

export async function hashBlob(pathname: string, maxBytes: number): Promise<HashedFile> {
  if (!pathname.startsWith(BLOB_PREFIX) || pathname.includes('..')) throw new HttpError(400, 'invalid blob pathname');
  const result = await getBlob(pathname);
  if (!result || result.statusCode !== 200) throw new HttpError(404, 'the uploaded file was not found in storage');
  return hashStream(result.stream, maxBytes);
}

export async function removeBlob(pathname: string): Promise<void> {
  if (!config.blobEnabled) return;
  await del(pathname).catch((error) => console.error('could not delete blob', pathname, error));
}
