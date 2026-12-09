import { config } from '@/lib/config';

/** Uma versão do app Rainha DPC publicada pelo CI como release do GitHub. */
export type AppUpdate = {
  versionCode: number;
  versionName: string;
  sha256: string;
  size: number;
  /** URL HTTPS do asset no GitHub. O aparelho a recebe por redirecionamento de /api/v1/app-update/<versionCode>. */
  downloadUrl: string;
};

/** O CI grava na descrição da release uma linha `<!-- rainha-dpc-update {json} -->` com estes campos. */
const MARKER_RE = /<!--\s*rainha-dpc-update\s+(\{[\s\S]*?\})\s*-->/;
export const APK_ASSET_NAME = 'app-release.apk';

const TTL_MS = 5 * 60 * 1000;
const FAILURE_TTL_MS = 60 * 1000;

type Cache = { at: number; ttl: number; value: AppUpdate | null };
let cache: Cache | null = null;

/** Limpa o cache em memória (usado pelos testes). */
export function resetUpdateCache(): void {
  cache = null;
}

/**
 * Extrai a atualização de um JSON de release do GitHub (um item de `GET /repos/{repo}/releases`). Devolve null se a
 * release não traz metadados válidos: nesse caso nenhum aparelho recebe a oferta, em vez de receber algo suspeito.
 */
export function parseRelease(release: any, repo: string): AppUpdate | null {
  if (!release || typeof release !== 'object' || release.draft === true || release.prerelease === true) return null;
  const match = MARKER_RE.exec(typeof release.body === 'string' ? release.body : '');
  if (!match) return null;
  let meta: any;
  try {
    meta = JSON.parse(match[1]);
  } catch {
    return null;
  }
  const { versionCode, versionName, sha256, size } = meta ?? {};
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_000_000_000) return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
  if (!Number.isInteger(size) || size < 1) return null;
  const asset = Array.isArray(release.assets) ? release.assets.find((item: any) => item?.name === APK_ASSET_NAME) : null;
  if (!asset || typeof asset.browser_download_url !== 'string') return null;
  // O asset precisa ser o da própria release do repositório configurado e ter o tamanho anunciado.
  const prefix = `https://github.com/${repo}/releases/download/`;
  if (!asset.browser_download_url.startsWith(prefix)) return null;
  if (asset.size !== undefined && asset.size !== size) return null;
  return {
    versionCode,
    versionName: typeof versionName === 'string' ? versionName.slice(0, 40) : String(versionCode),
    sha256: sha256.toLowerCase(),
    size,
    downloadUrl: asset.browser_download_url
  };
}

/**
 * Maior versão publicada pelo repositório configurado entre as últimas releases (rascunhos e pré-lançamentos são
 * ignorados). Escolhe pelo versionCode, não pela data: se dois builds terminarem fora de ordem, vale o mais novo.
 * Usa cache em memória: 5 min em caso de sucesso e 1 min em
 * falha (mantendo a última boa). Nunca lança: sem rede ou sem release, simplesmente não há atualização a oferecer.
 */
export async function latestUpdate(): Promise<AppUpdate | null> {
  const repo = config.updateRepo;
  if (!repo) return null;
  if (cache && Date.now() - cache.at < cache.ttl) return cache.value;
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'rainha-dpc-admin',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    // Opcional: só eleva o limite de requisições da API do GitHub (o repositório é público).
    if (process.env.DPC_UPDATE_GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.DPC_UPDATE_GITHUB_TOKEN}`;
    const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: 'no-store'
    });
    if (response.status === 404) {
      cache = { at: Date.now(), ttl: TTL_MS, value: null };
    } else if (!response.ok) {
      throw new Error(`GitHub respondeu HTTP ${response.status}`);
    } else {
      const releases = await response.json();
      const offers = (Array.isArray(releases) ? releases : []).map((release) => parseRelease(release, repo)).filter((item): item is AppUpdate => item !== null);
      const best = offers.reduce<AppUpdate | null>((top, item) => (top && top.versionCode >= item.versionCode ? top : item), null);
      cache = { at: Date.now(), ttl: TTL_MS, value: best };
    }
  } catch (error) {
    console.error('latestUpdate:', error instanceof Error ? error.message : error);
    cache = { at: Date.now(), ttl: FAILURE_TTL_MS, value: cache?.value ?? null };
  }
  return cache.value;
}

/** O que o servidor diz a um aparelho no check-in: null quando ele já está na versão mais recente (ou acima). */
export function offerFor(update: AppUpdate | null, deviceVersionCode: number | null) {
  if (!update || !deviceVersionCode || update.versionCode <= deviceVersionCode) return null;
  return {
    versionCode: update.versionCode,
    versionName: update.versionName,
    sha256: update.sha256,
    size: update.size,
    url: `/api/v1/app-update/${update.versionCode}`
  };
}
