'use client';

import { upload } from '@vercel/blob/client';
import { useRef, useState } from 'react';
import { Tabs } from '@heroui/react';
import { IconBox } from '@/components/icons';
import { byNewest, DeployPanel, versionLabel, type CatalogApp, type DeviceOption, type Install } from '@/components/AppDeploy';
import { ActionButton, Badge, EmptyState, DataTable, Grid, Loading, Muted, Notice, PageHead, Panel, TextInput, useToast, When } from '@/components/ui';
import { api, errorText, getCsrf, useLoad } from '@/lib/client';

type AppRow = CatalogApp;

const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

export default function AppsPage() {
  const notify = useToast();
  const { data, error, reload } = useLoad<{
    apps: AppRow[];
    installs: Record<string, Install[]>;
    devices: DeviceOption[];
    blobEnabled: boolean;
    blobAccess: 'private' | 'public';
    maxApkBytes: number;
  }>('/api/apps');
  const [deploy, setDeploy] = useState<{ packageName: string; mode: 'update' | 'rollback' } | null>(null);
  const deployRef = useRef<HTMLDivElement>(null);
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
  const groups = new Map<string, AppRow[]>();
  for (const app of data.apps) groups.set(app.packageName, [...(groups.get(app.packageName) ?? []), app]);
  for (const list of groups.values()) list.sort(byNewest);
  const existing = groups.get(packageName.trim()) ?? [];
  const open = deploy ? groups.get(deploy.packageName) : undefined;

  async function register() {
    if (!PACKAGE_RE.test(packageName.trim())) throw new Error('Nome de pacote inválido.');
    if (!/^\d{1,10}$/.test(versionCode.trim())) throw new Error('Informe o código da versão (número inteiro): é ele que ordena as versões, no update e no rollback.');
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
      notify(existing.length ? 'Nova versão registrada. As anteriores continuam no catálogo.' : 'APK registrado no catálogo.');
      setFile(null);
      setUrl('');
      await reload();
    } finally {
      setProgress('');
    }
  }

  return (
    <>
      <PageHead title="Aplicativos" eyebrow="Configuração">
        Catálogo de APKs com todas as versões. Envie uma nova versão, atualize os aparelhos que já têm o app ou volte a uma versão anterior. Instalar um app não o libera: inclua o pacote na lista de permitidos da política.
      </PageHead>
      {open && deploy ? (
        <div ref={deployRef} className="mb-5">
          <DeployPanel
            key={`${deploy.packageName}-${deploy.mode}`}
            versions={open}
            devices={data.devices}
            installs={data.installs[deploy.packageName] ?? []}
            mode={deploy.mode}
            onClose={() => setDeploy(null)}
            onDone={reload}
          />
        </div>
      ) : null}
      <Grid>
        <Panel title={existing.length ? `Nova versão de ${existing[0].label}` : 'Adicionar APK'} description="Versões antigas nunca são apagadas ao enviar uma nova.">
          {data.blobEnabled ? (
            <Tabs selectedKey={mode} onSelectionChange={(key) => setSource(key === 'external' ? 'external' : 'blob')}>
              <Tabs.ListContainer>
                <Tabs.List aria-label="Origem do APK">
                  <Tabs.Tab id="blob">
                    Enviar arquivo
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="external">
                    URL externa
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          ) : (
            <Notice status="accent">
              O envio de arquivos exige o Vercel Blob (variável BLOB_READ_WRITE_TOKEN). Enquanto isso, registre o APK por uma URL https.
            </Notice>
          )}
          {mode === 'blob' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="file" className="text-sm font-medium">
                Arquivo .apk (até {(data.maxApkBytes / 1048576).toFixed(0)} MB)
              </label>
              <input
                id="file"
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full rounded-[var(--field-radius,var(--radius))] border border-field-border bg-field-background px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-xs file:font-semibold file:uppercase file:tracking-wider file:text-accent-foreground"
              />
            </div>
          ) : (
            <TextInput
              label="URL https do APK"
              type="url"
              inputProps={{ placeholder: 'https://exemplo.com/app.apk' }}
              description="O painel baixa o arquivo uma vez para calcular o SHA-256; o aparelho baixa direto desta URL e confere o hash."
              value={url}
              onChange={setUrl}
            />
          )}
          <TextInput label="Nome do pacote" inputProps={{ placeholder: 'com.exemplo.pos' }} value={packageName} onChange={setPackageName} />
          <TextInput label="Rótulo" inputProps={{ placeholder: 'POS' }} value={label} onChange={setLabel} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextInput label="Versão" inputProps={{ placeholder: '1.2.0' }} value={versionName} onChange={setVersionName} />
            <TextInput
              label="Código da versão"
              type="number"
              inputProps={{ min: 0, placeholder: existing[0]?.versionCode != null ? String(existing[0].versionCode + 1) : '12' }}
              description={existing.length ? `Maior código no catálogo: ${existing[0].versionCode ?? '—'}. Use um número maior para atualizar.` : 'Número inteiro que cresce a cada versão (versionCode do APK).'}
              value={versionCode}
              onChange={setVersionCode}
            />
          </div>
          <p className="min-h-[1.2em] text-sm text-muted" role="status">{progress}</p>
          <div>
            <ActionButton onAction={register}>Adicionar ao catálogo</ActionButton>
          </div>
        </Panel>

        {groups.size === 0 ? (
          <Panel wide title="Catálogo" description="APKs que podem ser instalados nos aparelhos, por comando ou no enrollment.">
            <EmptyState icon={<IconBox />} title="Catálogo vazio">Adicione um APK ao lado (por exemplo, o Chrome) para instalá-lo nos aparelhos.</EmptyState>
          </Panel>
        ) : null}
      </Grid>

      <div className="mt-5 flex flex-col gap-5">
        {[...groups.entries()].map(([pkg, versions]) => {
          const latest = versions[0];
          const installs = data.installs[pkg] ?? [];
          const outdated = installs.filter((item) => item.versionCode !== null && latest.versionCode !== null && item.versionCode < latest.versionCode).length;
          return (
            <Panel
              key={pkg}
              wide
              title={latest.label}
              description={
                <>
                  <code className="text-xs">{pkg}</code> · mais recente {versionLabel(latest)} · instalado em {installs.length} aparelho(s)
                  {outdated ? <span className="font-medium text-warning"> · {outdated} desatualizado(s)</span> : null}
                </>
              }
              actions={
                <>
                  <ActionButton
                    size="sm"
                    onAction={() => {
                      setDeploy({ packageName: pkg, mode: 'update' });
                      setTimeout(() => deployRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                    }}
                  >
                    Atualizar aparelhos
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    isDisabled={versions.length < 2}
                    onAction={() => {
                      setDeploy({ packageName: pkg, mode: 'rollback' });
                      setTimeout(() => deployRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                    }}
                  >
                    Rollback
                  </ActionButton>
                </>
              }
            >
              <DataTable
                label={`Versões de ${latest.label}`}
                columns={['Versão', 'Código', 'Aparelhos', 'Tamanho', 'Origem', 'SHA-256', 'Enviado', '']}
                rows={versions.map((app, index) => ({
                  id: app.id,
                  cells: [
                    <span key="v" className="font-medium">
                      {app.versionName ?? '—'} {index === 0 ? <Badge kind="ok">mais recente</Badge> : null}
                    </span>,
                    app.versionCode ?? '—',
                    app.versionCode === null ? '—' : installs.filter((item) => item.versionCode === app.versionCode).length,
                    `${(app.size / 1048576).toFixed(1)} MB`,
                    <Badge key="o" kind={app.storage === 'blob' ? 'info' : ''}>{app.storage === 'blob' ? 'Blob' : 'URL'}</Badge>,
                    <code key="h" className="text-xs">{app.sha256.slice(0, 12)}…</code>,
                    <When key="w" value={app.createdAt} />,
                    <ActionButton
                      key="d"
                      size="sm"
                      variant="ghost"
                      onAction={async () => {
                        if (!confirm(`Excluir a versão ${versionLabel(app)} de ${app.label} do catálogo? Esta ação não remove o app dos aparelhos.`)) return;
                        await api('DELETE', `/api/apps/${encodeURIComponent(app.id)}`);
                        notify('Versão removida do catálogo.');
                        await reload();
                      }}
                    >
                      Excluir
                    </ActionButton>
                  ]
                }))}
              />
            </Panel>
          );
        })}
      </div>
    </>
  );
}
