'use client';

import { useEffect, useState } from 'react';
import { ActionButton, Badge, DataTable, Grid, Loading, Muted, Notice, PageHead, Panel, SelectInput, TextInput, Toggle, useToast, When } from '@/components/ui';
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
  const apps = useLoad<{ apps: Array<{ id: string; label: string; packageName: string; versionName: string | null }> }>('/api/apps');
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
  const catalog = apps.data?.apps ?? [];
  const appLabel = (id: string) => catalog.find((app) => app.id === id)?.label ?? 'app removido';
  // Só avisamos para a política global; um perfil escolhido pode ter outra lista.
  const notAllowed = profileId
    ? []
    : catalog.filter((app) => installIds.includes(app.id) && !(globalPolicy.data?.policy.allowedPackages ?? []).includes(app.packageName));
  const setField = (key: keyof Release, value: string) => setRelease({ ...release, [key]: value });

  return (
    <>
      <PageHead title="Enrollment">Gere QR codes para inscrever aparelhos como dispositivos totalmente gerenciados.</PageHead>
      <Grid>
        <Panel title="Novo enrollment">
          <TextInput label="Rótulo (para identificar o aparelho)" maxLength={100} value={label} onChange={setLabel} />
          <SelectInput
            label="Perfil de política do aparelho"
            value={profileId}
            onChange={setProfileId}
            options={[{ id: '', label: 'Padrão (política global)' }, ...(profiles.data?.profiles ?? []).map((profile) => ({ id: profile.id, label: profile.name }))]}
          />
          <TextInput label="Validade (horas, 1 a 168)" type="number" inputProps={{ min: 1, max: 168 }} value={hours} onChange={setHours} />
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Aplicativos para instalar no enrollment</span>
            {catalog.length ? (
              <>
                {catalog.map((app) => (
                  <Toggle
                    key={app.id}
                    title={`${app.label}${app.versionName ? ` ${app.versionName}` : ''}`}
                    help={app.packageName}
                    checked={installIds.includes(app.id)}
                    onChange={(on) => setInstallIds(on ? [...installIds, app.id] : installIds.filter((id) => id !== app.id))}
                  />
                ))}
                {notAllowed.length ? (
                  <Notice>
                    {notAllowed.map((app) => app.packageName).join(', ')} não está(ão) na lista de apps permitidos da política: será instalado, mas ficará oculto no
                    aparelho. Libere-o na política.
                  </Notice>
                ) : null}
              </>
            ) : (
              <Muted>Nenhum app no catálogo. Envie APKs (Chrome, por exemplo) na página Aplicativos para instalá-los durante o enrollment.</Muted>
            )}
          </div>
          <div>
            <ActionButton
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
              Gerar QR de provisionamento
            </ActionButton>
          </div>
        </Panel>

        <Panel title="Release do DPC">
          <Muted>
            Usado para montar o QR: URL do APK assinado, checksum do certificado (saída da CI) e URL pública deste painel. Campos em branco usam
            as variáveis de ambiente do projeto (PUBLIC_URL, DPC_APK_URL, DPC_APK_CHECKSUM).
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
        </Panel>

        {created ? (
          <Panel title={`QR para "${created.enrollment.label}"`} wide>
            <div className="flex flex-wrap items-start gap-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={created.qrDataUrl} alt="QR code de provisionamento" className="size-[260px] rounded-[var(--radius)] border border-border bg-white" />
              <div className="flex min-w-[260px] flex-1 flex-col gap-3">
                <p className="text-sm">
                  Escaneie na tela de boas-vindas do aparelho novo (após restaurar de fábrica, toque 6 vezes na tela). Esta é a única vez que o
                  token é exibido.
                </p>
                <p className="text-xs text-muted">Expira em <When value={created.enrollment.expiresAt} />. Uso único.</p>
                <div className="token">{created.token}</div>
              </div>
            </div>
            <div className="text-sm font-medium">Payload do QR (JSON)</div>
            <pre>{JSON.stringify(created.provisioning, null, 2)}</pre>
          </Panel>
        ) : null}

        <Panel title="Tokens de enrollment" wide>
          {enrollments.data.enrollments.length ? (
            <DataTable
              label="Tokens de enrollment"
              columns={['Rótulo', 'Perfil', 'Apps', 'Criado', 'Expira', 'Estado', '']}
              rows={enrollments.data.enrollments.map((item) => ({
                id: item.id,
                cells: [
                  item.label,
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
      </Grid>
    </>
  );
}
