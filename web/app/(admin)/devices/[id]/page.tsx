'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ActionButton, BackLink, Badge, DeviceBadges, Loading, PageHead, Panel, useToast, When } from '@/components/ui';
import { api, useLoad } from '@/lib/client';

type DeviceDetail = {
  id: string;
  name: string;
  model: string | null;
  manufacturer: string | null;
  androidVersion: string | null;
  sdkInt: number | null;
  enrolledAt: string;
  lastSeenAt: string | null;
  online: boolean;
  retired: boolean;
  profileId: string | null;
  profileName: string | null;
  appliedRevision: string | null;
  effectiveRevision: string;
  inSync: boolean;
  localChanges: boolean;
  override: Record<string, unknown>;
  effectivePolicy: unknown;
  status: Record<string, any> | null;
  installedPackages: string[];
  commands: Array<{ id: string; type: string; payload: Record<string, any>; status: string; resultMessage: string | null; createdAt: string }>;
};

const COMMANDS: Array<[string, string]> = [
  ['sync', 'Sincronizar agora'],
  ['lock_now', 'Bloquear tela'],
  ['reboot', 'Reiniciar'],
  ['reset_local_password', 'Redefinir senha local']
];

export default function DevicePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const notify = useToast();
  const path = `/api/devices/${encodeURIComponent(id)}`;
  const device = useLoad<DeviceDetail>(path);
  const catalog = useLoad<{ apps: Array<{ id: string; label: string; packageName: string; versionName: string | null }> }>('/api/apps');
  const profiles = useLoad<{ profiles: Array<{ id: string; name: string }> }>('/api/profiles');

  const [name, setName] = useState('');
  const [profileId, setProfileId] = useState('');
  const [appId, setAppId] = useState('');
  const [uninstall, setUninstall] = useState('');
  const [override, setOverride] = useState('{}');

  const current = device.data;
  useEffect(() => {
    if (!current) return;
    setName(current.name);
    setProfileId(current.profileId ?? '');
    setOverride(JSON.stringify(current.override, null, 2));
  }, [current]);

  if (!current) return <Loading error={device.error} />;
  const status = current.status ?? {};
  const apps = catalog.data?.apps ?? [];

  const send = async (type: string, payload: Record<string, unknown> = {}) => {
    await api('POST', `${path}/commands`, { type, payload });
    notify('Comando enfileirado. O dispositivo o executará no próximo contato.');
    await device.reload();
  };

  return (
    <>
      <PageHead
        title={current.name}
        actions={
          <>
            <DeviceBadges device={current} />
            <BackLink href="/devices" />
          </>
        }
      >
        <span className="mono">{current.id}</span>
      </PageHead>
      <div className="grid">
        <Panel title="Dispositivo">
          <dl className="kv">
            <dt>Fabricante / modelo</dt><dd>{[current.manufacturer, current.model].filter(Boolean).join(' ') || '—'}</dd>
            <dt>Android</dt><dd>{current.androidVersion ? `${current.androidVersion} (API ${current.sdkInt ?? '?'})` : '—'}</dd>
            <dt>Perfil</dt><dd>{current.profileName ?? 'Padrão (política global)'}</dd>
            <dt>Inscrito em</dt><dd><When value={current.enrolledAt} /></dd>
            <dt>Último contato</dt><dd><When value={current.lastSeenAt} /></dd>
            <dt>Política aplicada</dt><dd className="mono">{current.appliedRevision ?? 'nenhuma'}</dd>
            <dt>Política esperada</dt><dd className="mono">{current.effectiveRevision}</dd>
          </dl>
          <label htmlFor="name">Nome</label>
          <input id="name" type="text" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          {current.retired ? null : (
            <>
              <label htmlFor="profile">Perfil de política</label>
              <div className="row">
                <select id="profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                  <option value="">Padrão (política global)</option>
                  {(profiles.data?.profiles ?? []).map((profile) => (
                    <option key={profile.id} value={profile.id}>{profile.name}</option>
                  ))}
                </select>
                <ActionButton
                  className="ghost"
                  onAction={async () => {
                    await api('PUT', `${path}/profile`, { profileId: profileId || null });
                    notify('Perfil aplicado. O dispositivo receberá a política no próximo check-in.');
                    await device.reload();
                  }}
                >
                  Aplicar perfil
                </ActionButton>
              </div>
            </>
          )}
          <div className="actions">
            <ActionButton
              onAction={async () => {
                await api('PATCH', path, { name });
                notify('Nome salvo.');
                await device.reload();
              }}
            >
              Salvar nome
            </ActionButton>
            {current.retired ? null : (
              <ActionButton
                className="danger"
                onAction={async () => {
                  if (!confirm('Aposentar este dispositivo? Ele deixará de receber políticas e comandos.')) return;
                  await api('DELETE', path);
                  notify('Dispositivo aposentado.');
                  router.push('/devices');
                }}
              >
                Aposentar dispositivo
              </ActionButton>
            )}
          </div>
        </Panel>

        <Panel title="Status reportado">
          <dl className="kv">
            <dt>Origem da política</dt><dd>{status.policySource ?? '—'}</dd>
            <dt>Alterações locais</dt><dd>{status.localChanges ? 'sim' : 'não'}</dd>
            <dt>Modo quiosque</dt><dd>{status.kioskActive ? 'ativo' : 'inativo'}</dd>
            <dt>Bateria</dt><dd>{status.batteryPercent === undefined ? '—' : `${status.batteryPercent}%`}</dd>
            <dt>Versão do DPC</dt><dd>{status.appVersion ?? '—'}{status.appVersionCode ? ` (build ${status.appVersionCode})` : ''}</dd>
            <dt>Erro</dt><dd>{status.lastError ?? 'nenhum'}</dd>
          </dl>
        </Panel>

        <Panel title="Comandos">
          <p className="muted small">Comandos são entregues no próximo check-in do dispositivo (normalmente até 15 minutos).</p>
          <div className="actions">
            {current.retired ? (
              <span className="muted">Dispositivo aposentado.</span>
            ) : (
              COMMANDS.map(([type, label]) => (
                <ActionButton key={type} className="ghost" onAction={() => send(type)}>{label}</ActionButton>
              ))
            )}
          </div>
          <label htmlFor="install">Instalar aplicativo</label>
          <div className="row">
            <select id="install" value={appId} onChange={(e) => setAppId(e.target.value)}>
              <option value="">{apps.length ? 'Escolha um aplicativo…' : 'Catálogo vazio — registre um APK em "Aplicativos"'}</option>
              {apps.map((app) => (
                <option key={app.id} value={app.id}>{`${app.label} · ${app.packageName} ${app.versionName ?? ''}`.trim()}</option>
              ))}
            </select>
            <ActionButton
              disabled={current.retired}
              onAction={async () => {
                if (!appId) return notify('Escolha um aplicativo do catálogo.', true);
                await send('install_app', { appId });
              }}
            >
              Instalar
            </ActionButton>
          </div>
          <label htmlFor="uninstall">Desinstalar aplicativo (nome do pacote)</label>
          <div className="row">
            <input id="uninstall" type="text" placeholder="com.exemplo.app" value={uninstall} onChange={(e) => setUninstall(e.target.value)} />
            <ActionButton
              className="danger"
              disabled={current.retired}
              onAction={async () => {
                if (!uninstall.trim()) return notify('Informe o nome do pacote.', true);
                await send('uninstall_app', { packageName: uninstall.trim() });
              }}
            >
              Desinstalar
            </ActionButton>
          </div>
        </Panel>

        <Panel title="Histórico de comandos" wide>
          {current.commands.length ? (
            <table>
              <thead>
                <tr><th>Criado</th><th>Comando</th><th>Estado</th><th>Resultado</th></tr>
              </thead>
              <tbody>
                {current.commands.map((command) => (
                  <tr key={command.id}>
                    <td><When value={command.createdAt} /></td>
                    <td>{command.type}{command.payload.packageName ? ` · ${command.payload.packageName}` : ''}</td>
                    <td>
                      <Badge kind={command.status === 'succeeded' ? 'ok' : command.status === 'failed' ? 'bad' : 'warn'}>{command.status}</Badge>
                    </td>
                    <td>{command.resultMessage ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhum comando enviado.</p>
          )}
        </Panel>

        <Panel title="Override desta máquina">
          <p className="muted small">
            JSON parcial mesclado sobre a política do perfil do aparelho (ou a global, se ele não tiver perfil). Use null para voltar ao valor
            do perfil. Ex.: {'{"allowedPackages": ["com.exemplo.pos"]}'}
          </p>
          <textarea className="mono" rows={8} spellCheck={false} aria-label="Override em JSON" value={override} onChange={(e) => setOverride(e.target.value)} />
          <div className="actions">
            <ActionButton
              onAction={async () => {
                let body: unknown;
                try {
                  body = JSON.parse(override || '{}');
                } catch {
                  throw new Error('O override precisa ser JSON válido.');
                }
                await api('PUT', `${path}/override`, body);
                notify('Override salvo. O dispositivo aplicará no próximo check-in.');
                await device.reload();
              }}
            >
              Salvar override
            </ActionButton>
            <ActionButton
              className="ghost"
              onAction={async () => {
                await api('PUT', `${path}/override`, {});
                notify('Override removido.');
                await device.reload();
              }}
            >
              Remover override
            </ActionButton>
          </div>
        </Panel>

        <Panel title="Política efetiva">
          <pre>{JSON.stringify(current.effectivePolicy, null, 2)}</pre>
        </Panel>
        <Panel title={`Aplicativos instalados (${current.installedPackages.length})`}>
          <pre>{current.installedPackages.join('\n') || 'Nenhum informado ainda.'}</pre>
        </Panel>
      </div>
    </>
  );
}
