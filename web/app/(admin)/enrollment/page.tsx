'use client';

import { useEffect, useState } from 'react';
import { ActionButton, Badge, DataTable, Grid, Loading, Muted, Notice, PageHead, Panel, SelectInput, TextInput, Toggle, useToast, When } from '@/components/ui';
import { IconBox, IconChevron, IconCheck, IconQr } from '@/components/icons';
import { api, useLoad } from '@/lib/client';

type Release = { packageName: string; receiver: string; apkUrl: string; signatureChecksum: string; serverUrl: string };
type EnrollmentRow = { id: string; label: string; profileName: string | null; installAppIds: string[]; createdAt: string; expiresAt: string; status: string };
type Created = {
  enrollment: { label: string; expiresAt: string };
  token: string;
  provisioning: unknown;
  qrDataUrl: string;
};

export default function EnrollmentPage() {
  const notify = useToast();
  const enrollments = useLoad<{ enrollments: EnrollmentRow[] }>('/api/enrollments');
  const releaseLoad = useLoad<Release>('/api/settings/dpc-release');
  const profiles = useLoad<{ profiles: Array<{ id: string; name: string }> }>('/api/profiles');
  const apps = useLoad<{ apps: Array<{ id: string; label: string; packageName: string; versionName: string | null; versionCode: number | null; createdAt: string }> }>('/api/apps');
  const globalPolicy = useLoad<{ policy: { allowedPackages: string[] } }>('/api/policy');
  const [installIds, setInstallIds] = useState<string[]>([]);

  const [label, setLabel] = useState('Dispositivo');
  const [hours, setHours] = useState('24');
  const [profileId, setProfileId] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const [release, setRelease] = useState<Release | null>(null);

  useEffect(() => {
    if (releaseLoad.data) setRelease(releaseLoad.data);
  }, [releaseLoad.data]);

  if (!enrollments.data || !release) return <Loading error={enrollments.error ?? releaseLoad.error} />;
  // O catálogo guarda todas as versões; o enrollment instala a mais recente de cada pacote.
  const newest = new Map<string, NonNullable<typeof apps.data>['apps'][number]>();
  for (const app of apps.data?.apps ?? []) {
    const current = newest.get(app.packageName);
    if (!current || (app.versionCode ?? -1) > (current.versionCode ?? -1) || ((app.versionCode ?? -1) === (current.versionCode ?? -1) && app.createdAt > current.createdAt)) newest.set(app.packageName, app);
  }
  const catalog = [...newest.values()].sort((a, b) => a.label.localeCompare(b.label));
  const appLabel = (id: string) => {
    const app = apps.data?.apps.find((item) => item.id === id);
    return app ? `${app.label}${app.versionName ? ` ${app.versionName}` : ''}` : 'app removido';
  };
  // Só avisamos para a política global; um perfil escolhido pode ter outra lista.
  const notAllowed = profileId
    ? []
    : catalog.filter((app) => installIds.includes(app.id) && !(globalPolicy.data?.policy.allowedPackages ?? []).includes(app.packageName));
  const setField = (key: keyof Release, value: string) => setRelease({ ...release, [key]: value });

  const releaseReady = Boolean(release.apkUrl && release.signatureChecksum && release.serverUrl);
  return (
    <>
      <PageHead title="Enrollment" eyebrow="Operação">
        Gere o QR que transforma um aparelho restaurado de fábrica em dispositivo gerenciado, já com os apps que ele precisa.
      </PageHead>

      {!releaseReady ? (
        <div className="mb-5">
          <Notice status="accent">A release do DPC ainda não está completa (URL do APK, checksum e URL do painel). Abra &quot;Release do DPC&quot; no fim da página para preencher.</Notice>
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="flex flex-col gap-5">
          <Panel title="1 · Dados do aparelho" description="Como ele será identificado e qual política recebe.">
            <TextInput label="Rótulo (para identificar o aparelho)" maxLength={100} value={label} onChange={setLabel} />
            <SelectInput
              label="Perfil de política do aparelho"
              value={profileId}
              onChange={setProfileId}
              options={[{ id: '', label: 'Padrão (política global)' }, ...(profiles.data?.profiles ?? []).map((profile) => ({ id: profile.id, label: profile.name }))]}
            />
            <TextInput label="Validade do QR (horas, 1 a 168)" type="number" inputProps={{ min: 1, max: 168 }} value={hours} onChange={setHours} />
          </Panel>

          <Panel title="2 · Aplicativos para instalar" description="Instalados sozinhos assim que o aparelho se inscreve (opcional).">
            {catalog.length ? (
              <>
                <div className="flex flex-col gap-2">
                  {catalog.map((app) => {
                    const on = installIds.includes(app.id);
                    return (
                      <label key={app.id} className="pick" data-on={on}>
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--accent)]"
                          checked={on}
                          onChange={(event) => setInstallIds(event.target.checked ? [...installIds, app.id] : installIds.filter((id) => id !== app.id))}
                        />
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-lg text-accent">
                          <IconBox />
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-sm font-medium">
                            {app.label}
                            {app.versionName ? <span className="font-normal text-muted"> · {app.versionName}</span> : null}
                          </strong>
                          <span className="block truncate font-mono text-xs text-muted">{app.packageName}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {notAllowed.length ? (
                  <Notice>
                    {notAllowed.map((app) => app.packageName).join(', ')} não está(ão) na lista de apps permitidos da política: será instalado, mas ficará oculto no
                    aparelho. Libere-o na política.
                  </Notice>
                ) : null}
              </>
            ) : (
              <Muted>Nenhum app no catálogo ainda. Envie APKs na página Aplicativos para instalá-los durante o enrollment.</Muted>
            )}
          </Panel>

          <div>
            <ActionButton
              isDisabled={!releaseReady}
              onAction={async () => {
                const result = await api<Created>('POST', '/api/enrollments', {
                  label,
                  expiresInHours: Number(hours),
                  profileId: profileId || null,
                  installAppIds: installIds
                });
                setCreated(result);
                notify('Enrollment criado.');
                await enrollments.reload();
              }}
            >
              <IconQr /> Gerar QR de provisionamento
            </ActionButton>
          </div>
        </div>

        <div className="xl:sticky xl:top-6">
          {created ? (
            <Panel title={`QR para "${created.enrollment.label}"`} description={<>Expira em <When value={created.enrollment.expiresAt} />. Uso único.</>}>
              <div className="flex flex-col items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={created.qrDataUrl} alt="QR code de provisionamento" className="size-[260px] max-w-full rounded-xl border border-border bg-white p-2" />
                <ol className="w-full list-none space-y-1.5 text-sm text-muted">
                  <li className="flex gap-2"><IconCheck className="mt-0.5 shrink-0 text-success" /> Restaure o aparelho de fábrica.</li>
                  <li className="flex gap-2"><IconCheck className="mt-0.5 shrink-0 text-success" /> Na tela de boas-vindas, toque 6 vezes na tela.</li>
                  <li className="flex gap-2"><IconCheck className="mt-0.5 shrink-0 text-success" /> Escaneie este QR e aguarde a instalação.</li>
                </ol>
              </div>
              <div className="text-xs font-medium text-muted">Token (aparece só desta vez)</div>
              <div className="token">{created.token}</div>
              <details className="fold">
                <summary className="text-sm font-medium">
                  Payload do QR (JSON) <IconChevron className="chev text-muted" />
                </summary>
                <pre className="mt-3">{JSON.stringify(created.provisioning, null, 2)}</pre>
              </details>
            </Panel>
          ) : (
            <Panel title="QR de provisionamento">
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-14 text-center">
                <span className="grid size-14 place-items-center rounded-2xl bg-accent/10 text-3xl text-accent">
                  <IconQr />
                </span>
                <strong className="mt-1 text-[15px] font-semibold">O QR aparece aqui</strong>
                <p className="max-w-xs text-sm text-muted">Preencha os dados ao lado e gere o QR. O token só é exibido uma vez.</p>
              </div>
            </Panel>
          )}
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-5">
        <Panel title="Tokens de enrollment" description="QR gerados, quem já usou e quais apps foram pedidos." wide>
          {enrollments.data.enrollments.length ? (
            <DataTable
              label="Tokens de enrollment"
              columns={['Rótulo', 'Perfil', 'Apps', 'Criado', 'Expira', 'Estado', '']}
              rows={enrollments.data.enrollments.map((item) => ({
                id: item.id,
                cells: [
                  <span key="l" className="font-medium">{item.label}</span>,
                  item.profileName ?? 'Padrão',
                  item.installAppIds.length ? item.installAppIds.map(appLabel).join(', ') : '—',
                  <When key="c" value={item.createdAt} />,
                  <When key="e" value={item.expiresAt} />,
                  <Badge key="s" kind={item.status === 'used' ? 'ok' : item.status === 'active' ? 'warn' : 'bad'}>{item.status}</Badge>,
                  item.status === 'active' ? (
                    <ActionButton
                      key="r"
                      size="sm"
                      variant="ghost"
                      onAction={async () => {
                        await api('DELETE', `/api/enrollments/${encodeURIComponent(item.id)}`);
                        notify('Token revogado.');
                        await enrollments.reload();
                      }}
                    >
                      Revogar
                    </ActionButton>
                  ) : null
                ]
              }))}
            />
          ) : (
            <Muted>Nenhum enrollment criado.</Muted>
          )}
        </Panel>

        <Panel>
          <details className="fold" open={!releaseReady}>
            <summary>
              <span>
                <strong className="block text-base font-semibold">Release do DPC</strong>
                <span className="text-[13px] text-muted">Avançado: APK assinado, checksum do certificado e URL pública deste painel.</span>
              </span>
              <IconChevron className="chev text-xl text-muted" />
            </summary>
            <div className="mt-4 flex flex-col gap-4">
              <Muted>
                Usado para montar o QR. Campos em branco usam as variáveis de ambiente do projeto (PUBLIC_URL, DPC_APK_URL, DPC_APK_CHECKSUM).
              </Muted>
              <TextInput label="Nome do pacote" value={release.packageName} onChange={(value) => setField('packageName', value)} />
              <TextInput label="Receiver de administrador" value={release.receiver} onChange={(value) => setField('receiver', value)} />
              <TextInput label="URL HTTPS do APK" type="url" inputProps={{ placeholder: 'https://github.com/…/rainha-dpc.apk' }} value={release.apkUrl} onChange={(value) => setField('apkUrl', value)} />
              <TextInput
                label="Checksum do certificado de assinatura"
                inputProps={{ placeholder: 'SHA-256 do certificado (URL-safe Base64)' }}
                value={release.signatureChecksum}
                onChange={(value) => setField('signatureChecksum', value)}
              />
              <TextInput label="URL pública deste painel (HTTPS)" type="url" inputProps={{ placeholder: 'https://painel.exemplo.com' }} value={release.serverUrl} onChange={(value) => setField('serverUrl', value)} />
              <div>
                <ActionButton
                  variant="secondary"
                  onAction={async () => {
                    const body = Object.fromEntries(Object.entries(release).map(([key, value]) => [key, String(value).trim()]));
                    await api('PUT', '/api/settings/dpc-release', body);
                    notify('Release salvo.');
                    await releaseLoad.reload();
                  }}
                >
                  Salvar release
                </ActionButton>
              </div>
            </div>
          </details>
        </Panel>
      </div>
    </>
  );
}
