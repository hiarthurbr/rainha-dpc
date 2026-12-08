'use client';

import { upload } from '@vercel/blob/client';
import { useState } from 'react';
import { ActionButton, Badge, Loading, PageHead, Panel, useToast } from '@/components/ui';
import { api, errorText, getCsrf, useLoad } from '@/lib/client';

type AppRow = {
  id: string;
  label: string;
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  size: number;
  sha256: string;
  storage: 'blob' | 'external';
};

const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

export default function AppsPage() {
  const notify = useToast();
  const { data, error, reload } = useLoad<{ apps: AppRow[]; blobEnabled: boolean; blobAccess: 'private' | 'public'; maxApkBytes: number }>('/api/apps');
  const [source, setSource] = useState<'blob' | 'external'>('blob');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [packageName, setPackageName] = useState('');
  const [label, setLabel] = useState('');
  const [versionName, setVersionName] = useState('');
  const [versionCode, setVersionCode] = useState('');
  const [progress, setProgress] = useState('');

  if (!data) return <Loading error={error} />;
  const mode = data.blobEnabled ? source : 'external';

  async function register() {
    if (!PACKAGE_RE.test(packageName.trim())) throw new Error('Nome de pacote inválido.');
    const meta = { packageName: packageName.trim(), label: label.trim(), versionName: versionName.trim(), versionCode: versionCode.trim() };
    try {
      if (mode === 'blob') {
        if (!file) throw new Error('Escolha um arquivo .apk.');
        if (!/\.apk$/i.test(file.name)) throw new Error('O arquivo precisa ser um .apk.');
        if (file.size > data!.maxApkBytes) throw new Error(`O APK passa do limite de ${(data!.maxApkBytes / 1048576).toFixed(0)} MB.`);
        setProgress('Enviando para o armazenamento…');
        const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.apk$/i, '');
        // Envio direto do navegador ao Vercel Blob (privado): o arquivo não passa pelas funções da Vercel.
        // Tenta o modo configurado e, se o Blob recusar (store do outro tipo), o outro.
        const modes = data!.blobAccess === 'private' ? (['private', 'public'] as const) : (['public', 'private'] as const);
        let blob;
        let firstError = '';
        for (const access of modes) {
          try {
            blob = await upload(`apks/${safeName}.apk`, file, {
              access,
              handleUploadUrl: '/api/apps/upload',
              headers: { 'x-csrf-token': getCsrf() },
              contentType: 'application/vnd.android.package-archive',
              onUploadProgress: ({ percentage }) => setProgress(`Enviando… ${Math.round(percentage)}%`)
            });
            break;
          } catch (error) {
            firstError ||= error instanceof Error ? error.message : String(error);
          }
        }
        if (!blob) throw new Error(`Falha no envio ao Blob: ${firstError}`);
        setProgress('Conferindo o arquivo (SHA-256)…');
        try {
          await api('POST', '/api/apps', { source: 'blob', pathname: blob.pathname, ...meta });
        } catch (error) {
          throw new Error(`O arquivo foi enviado, mas o registro no catálogo falhou: ${errorText(error)}`);
        }
      } else {
        if (!url.trim()) throw new Error('Informe a URL https do APK.');
        setProgress('Baixando e conferindo o arquivo (SHA-256)…');
        await api('POST', '/api/apps', { source: 'external', url: url.trim(), ...meta });
      }
      notify('APK registrado no catálogo.');
      setFile(null);
      setUrl('');
      await reload();
    } finally {
      setProgress('');
    }
  }

  return (
    <>
      <PageHead title="Aplicativos">
        APKs disponíveis para instalação remota. Instalar um app no aparelho não o libera: inclua o pacote na lista de permitidos da política.
      </PageHead>
      <div className="grid">
        <Panel title="Adicionar APK">
          {data.blobEnabled ? (
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={mode === 'blob'} className={mode === 'blob' ? 'active' : ''} onClick={() => setSource('blob')}>
                Enviar arquivo
              </button>
              <button type="button" role="tab" aria-selected={mode === 'external'} className={mode === 'external' ? 'active' : ''} onClick={() => setSource('external')}>
                URL externa
              </button>
            </div>
          ) : (
            <p className="notice info">
              O envio de arquivos exige o Vercel Blob (variável BLOB_READ_WRITE_TOKEN). Enquanto isso, registre o APK por uma URL https.
            </p>
          )}
          {mode === 'blob' ? (
            <>
              <label htmlFor="file">Arquivo .apk (até {(data.maxApkBytes / 1048576).toFixed(0)} MB)</label>
              <input id="file" type="file" accept=".apk,application/vnd.android.package-archive" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </>
          ) : (
            <>
              <label htmlFor="url">URL https do APK</label>
              <input id="url" type="url" placeholder="https://exemplo.com/app.apk" value={url} onChange={(e) => setUrl(e.target.value)} />
              <p className="muted small">O painel baixa o arquivo uma vez para calcular o SHA-256; o aparelho baixa direto desta URL e confere o hash.</p>
            </>
          )}
          <label htmlFor="pkg">Nome do pacote</label>
          <input id="pkg" type="text" placeholder="com.exemplo.pos" value={packageName} onChange={(e) => setPackageName(e.target.value)} />
          <label htmlFor="label">Rótulo</label>
          <input id="label" type="text" placeholder="POS" value={label} onChange={(e) => setLabel(e.target.value)} />
          <div className="row">
            <div>
              <label htmlFor="version">Versão</label>
              <input id="version" type="text" placeholder="1.2.0" value={versionName} onChange={(e) => setVersionName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="code">Código da versão</label>
              <input id="code" type="number" min={0} placeholder="12" value={versionCode} onChange={(e) => setVersionCode(e.target.value)} />
            </div>
          </div>
          <p className="muted small" role="status">{progress}</p>
          <div className="actions">
            <ActionButton className="brand" onAction={register}>Adicionar ao catálogo</ActionButton>
          </div>
        </Panel>

        <Panel wide>
          {data.apps.length ? (
            <table>
              <thead>
                <tr><th>Aplicativo</th><th>Pacote</th><th>Versão</th><th>Tamanho</th><th>Origem</th><th>SHA-256</th><th /></tr>
              </thead>
              <tbody>
                {data.apps.map((app) => (
                  <tr key={app.id}>
                    <td>{app.label}</td>
                    <td>{app.packageName}</td>
                    <td>{app.versionName ?? app.versionCode ?? '—'}</td>
                    <td>{(app.size / 1048576).toFixed(1)} MB</td>
                    <td><Badge kind={app.storage === 'blob' ? 'info' : ''}>{app.storage === 'blob' ? 'Blob' : 'URL'}</Badge></td>
                    <td><code className="small">{app.sha256.slice(0, 12)}…</code></td>
                    <td>
                      <ActionButton
                        className="ghost small-btn"
                        onAction={async () => {
                          if (!confirm(`Excluir ${app.label} (${app.packageName}) do catálogo?`)) return;
                          await api('DELETE', `/api/apps/${encodeURIComponent(app.id)}`);
                          notify('Aplicativo removido do catálogo.');
                          await reload();
                        }}
                      >
                        Excluir
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Catálogo vazio.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
