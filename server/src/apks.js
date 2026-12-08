import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { HttpError } from './http.js';

export const SHA256_RE = /^[a-f0-9]{64}$/;

export function apkPath(apkDir, sha256) {
  if (!SHA256_RE.test(sha256)) throw new HttpError(400, 'invalid sha256');
  return join(apkDir, `${sha256}.apk`);
}

/**
 * Streams an uploaded APK to disk while hashing it, so large files never sit in memory.
 * Accepts only zip-formatted payloads (APKs are zip archives) and enforces a size cap.
 */
export async function storeUpload(req, { apkDir, maxBytes }) {
  await fs.mkdir(apkDir, { recursive: true });
  const tmp = join(apkDir, `upload-${randomUUID()}.tmp`);
  const hash = createHash('sha256');
  const out = createWriteStream(tmp, { flags: 'wx' });
  let size = 0;
  let head = Buffer.alloc(0);

  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) throw new HttpError(413, `APK is larger than ${maxBytes} bytes`);
      if (head.length < 4) head = Buffer.concat([head, chunk]).subarray(0, 4);
      hash.update(chunk);
      if (!out.write(chunk)) await once(out, 'drain');
    }
    out.end();
    await once(out, 'finish');
    const isZip = head.length === 4 && head[0] === 0x50 && head[1] === 0x4b;
    if (size === 0 || !isZip) throw new HttpError(400, 'upload is not an APK file');
  } catch (error) {
    out.destroy();
    await fs.rm(tmp, { force: true });
    throw error;
  }

  const sha256 = hash.digest('hex');
  const finalPath = apkPath(apkDir, sha256);
  await fs.rename(tmp, finalPath);
  return { sha256, size, path: finalPath };
}

export async function removeApkFile(apkDir, sha256) {
  await fs.rm(apkPath(apkDir, sha256), { force: true });
}
