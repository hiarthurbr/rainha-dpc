'use client';

import { useEffect, useState } from 'react';
import { ActionButton, Badge, Loading, PageHead, Panel, useToast, When } from '@/components/ui';
import { api, useLoad } from '@/lib/client';

type Release = { packageName: string; receiver: string; apkUrl: string; signatureChecksum: string; serverUrl: string };
type EnrollmentRow = { id: string; label: string; profileName: string | null; createdAt: string; expiresAt: string; status: string };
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

  const [label, setLabel] = useState('Dispositivo');
  const [hours, setHours] = useState('24');
  const [profileId, setProfileId] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const [release, setRelease] = useState<Release | null>(null);

  useEffect(() => {
    if (releaseLoad.data) setRelease(releaseLoad.data);
  }, [releaseLoad.data]);

  if (!enrollments.data || !release) return <Loading error={enrollments.error ?? releaseLoad.error} />;
  const setField = (key: keyof Release, value: string) => setRelease({ ...release, [key]: value });

  return (
    <>
      <PageHead title="Enrollment">Gere QR codes para inscrever aparelhos como dispositivos totalmente gerenciados.</PageHead>
      <div className="grid">
        <Panel title="Novo enrollment">
          <label htmlFor="label">Rótulo (para identificar o aparelho)</label>
          <input id="label" type="text" maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
          <label htmlFor="profile">Perfil de política do aparelho</label>
          <select id="profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Padrão (política global)</option>
            {(profiles.data?.profiles ?? []).map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.name}</option>
            ))}
          </select>
          <label htmlFor="hours">Validade (horas, 1 a 168)</label>
          <input id="hours" type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />
          <div className="actions">
            <ActionButton
              className="brand"
              onAction={async () => {
                const result = await api<Created>('POST', '/api/enrollments', {
                  label,
                  expiresInHours: Number(hours),
                  profileId: profileId || null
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
          <p className="muted small">
            Usado para montar o QR: URL do APK assinado, checksum do certificado (saída da CI) e URL pública deste painel. Campos em branco usam
            as variáveis de ambiente do projeto (PUBLIC_URL, DPC_APK_URL, DPC_APK_CHECKSUM).
          </p>
          <label htmlFor="packageName">Nome do pacote</label>
          <input id="packageName" type="text" value={release.packageName} onChange={(e) => setField('packageName', e.target.value)} />
          <label htmlFor="receiver">Receiver de administrador</label>
          <input id="receiver" type="text" value={release.receiver} onChange={(e) => setField('receiver', e.target.value)} />
          <label htmlFor="apkUrl">URL HTTPS do APK</label>
          <input id="apkUrl" type="url" placeholder="https://github.com/…/rainha-dpc.apk" value={release.apkUrl} onChange={(e) => setField('apkUrl', e.target.value)} />
          <label htmlFor="checksum">Checksum do certificado de assinatura</label>
          <input id="checksum" type="text" placeholder="SHA-256 do certificado (URL-safe Base64)" value={release.signatureChecksum} onChange={(e) => setField('signatureChecksum', e.target.value)} />
          <label htmlFor="serverUrl">URL pública deste painel (HTTPS)</label>
          <input id="serverUrl" type="url" placeholder="https://painel.exemplo.com" value={release.serverUrl} onChange={(e) => setField('serverUrl', e.target.value)} />
          <div className="actions">
            <ActionButton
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
            <div className="qr">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={created.qrDataUrl} alt="QR code de provisionamento" />
              <div>
                <p>
                  Escaneie na tela de boas-vindas do aparelho novo (após restaurar de fábrica, toque 6 vezes na tela). Esta é a única vez que o
                  token é exibido.
                </p>
                <p className="small muted">Expira em <When value={created.enrollment.expiresAt} />. Uso único.</p>
                <div className="token">{created.token}</div>
              </div>
            </div>
            <label>Payload do QR (JSON)</label>
            <pre>{JSON.stringify(created.provisioning, null, 2)}</pre>
          </Panel>
        ) : null}

        <Panel title="Tokens de enrollment" wide>
          {enrollments.data.enrollments.length ? (
            <table>
              <thead>
                <tr><th>Rótulo</th><th>Perfil</th><th>Criado</th><th>Expira</th><th>Estado</th><th /></tr>
              </thead>
              <tbody>
                {enrollments.data.enrollments.map((item) => (
                  <tr key={item.id}>
                    <td>{item.label}</td>
                    <td>{item.profileName ?? 'Padrão'}</td>
                    <td><When value={item.createdAt} /></td>
                    <td><When value={item.expiresAt} /></td>
                    <td><Badge kind={item.status === 'used' ? 'ok' : item.status === 'active' ? 'warn' : 'bad'}>{item.status}</Badge></td>
                    <td>
                      {item.status === 'active' ? (
                        <ActionButton
                          className="ghost small-btn"
                          onAction={async () => {
                            await api('DELETE', `/api/enrollments/${encodeURIComponent(item.id)}`);
                            notify('Token revogado.');
                            await enrollments.reload();
                          }}
                        >
                          Revogar
                        </ActionButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhum enrollment criado.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
