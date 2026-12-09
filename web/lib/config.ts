/** Configuração lida do ambiente a cada uso (nada é capturado na carga do módulo, o que facilita os testes). */

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export const config = {
  get databaseUrl(): string {
    return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  },
  /** PEM da chave privada ECDSA P-256 que assina as políticas. Aceita "\n" escapado (comum em variáveis de ambiente). */
  get signingKeyPem(): string {
    return (process.env.POLICY_SIGNING_KEY || '').replace(/\\n/g, '\n').trim();
  },
  /** Token exigido para criar o primeiro administrador pela página /setup. */
  get setupToken(): string {
    return process.env.SETUP_TOKEN || '';
  },
  get sessionHours(): number {
    const value = Number(process.env.SESSION_HOURS || 8);
    return Number.isFinite(value) && value > 0 && value <= 72 ? value : 8;
  },
  get maxApkBytes(): number {
    const value = Number(process.env.MAX_APK_BYTES || 300 * 1024 * 1024);
    return Number.isFinite(value) && value > 0 ? value : 300 * 1024 * 1024;
  },
  /** Deve coincidir com o tipo do Blob store criado na Vercel (private ou public). Padrão: private. */
  get blobAccess(): 'private' | 'public' {
    return process.env.BLOB_ACCESS?.trim().toLowerCase() === 'public' ? 'public' : 'private';
  },
  get blobEnabled(): boolean {
    return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
  },
  /**
   * Repositório GitHub (owner/repo) cujas releases trazem o APK do DPC; o servidor anuncia aos aparelhos a release
   * mais recente (a mais nova que não seja pré-lançamento). "off" desliga a atualização automática do app.
   */
  get updateRepo(): string {
    const value = (process.env.DPC_UPDATE_REPO ?? 'hiarthurbr/rainha-dpc').trim();
    return /^[\w.-]+\/[\w.-]+$/.test(value) ? value : '';
  },
  /**
   * URL pública HTTPS do painel, gravada nos QR codes. Ordem: PUBLIC_URL, domínio de produção da Vercel
   * (VERCEL_PROJECT_PRODUCTION_URL, definido automaticamente). Vazio se nenhum existir.
   */
  get publicUrl(): string {
    if (process.env.PUBLIC_URL) return trimSlash(process.env.PUBLIC_URL);
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${trimSlash(process.env.VERCEL_PROJECT_PRODUCTION_URL)}`;
    return '';
  }
};
