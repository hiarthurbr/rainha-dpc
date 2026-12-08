'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DeviceBadges, Loading, PageHead, Panel, When } from '@/components/ui';
import { useLoad } from '@/lib/client';

type Summary = {
  devices: number;
  online: number;
  offline: number;
  outOfSync: number;
  withLocalChanges: number;
  profiles: number;
  pendingEnrollments: number;
  recentDevices: Array<{ id: string; name: string; profileName: string | null; lastSeenAt: string | null; retired: boolean; online: boolean; inSync: boolean; localChanges: boolean }>;
  recentActivity: Array<{ id: number; actor: string; action: string; createdAt: string }>;
};

function Tile({ label, value, href, kind = '' }: { label: string; value: number; href: string; kind?: string }) {
  return (
    <Link className={`tile ${kind}`.trim()} href={href}>
      <strong>{value}</strong>
      <span>{label}</span>
    </Link>
  );
}

export default function OverviewPage() {
  const router = useRouter();
  const { data, error } = useLoad<Summary>('/api/summary');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Visão geral">Situação da frota. Online = contato nos últimos 60 minutos.</PageHead>
      <div className="tiles">
        <Tile label="Dispositivos" value={data.devices} href="/devices" />
        <Tile label="Online" value={data.online} href="/devices" kind="ok" />
        <Tile label="Offline" value={data.offline} href="/devices" kind={data.offline ? 'warn' : ''} />
        <Tile label="Política pendente" value={data.outOfSync} href="/devices" kind={data.outOfSync ? 'warn' : ''} />
        <Tile label="Alterações locais" value={data.withLocalChanges} href="/devices" kind={data.withLocalChanges ? 'warn' : ''} />
        <Tile label="Perfis" value={data.profiles} href="/profiles" />
        <Tile label="Enrollments ativos" value={data.pendingEnrollments} href="/enrollment" />
      </div>
      <div className="grid">
        <Panel title="Contatos recentes">
          {data.recentDevices.length ? (
            <table>
              <thead>
                <tr><th>Nome</th><th>Perfil</th><th>Estado</th><th>Último contato</th></tr>
              </thead>
              <tbody>
                {data.recentDevices.map((device) => (
                  <tr key={device.id} className="clickable" onClick={() => router.push(`/devices/${encodeURIComponent(device.id)}`)}>
                    <td>{device.name}</td>
                    <td>{device.profileName ?? 'Padrão'}</td>
                    <td><DeviceBadges device={device} /></td>
                    <td><When value={device.lastSeenAt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhum dispositivo ainda. Gere um QR em &quot;Enrollment&quot;.</p>
          )}
        </Panel>
        <Panel title="Atividade recente">
          {data.recentActivity.length ? (
            <table>
              <thead>
                <tr><th>Quando</th><th>Quem</th><th>Ação</th></tr>
              </thead>
              <tbody>
                {data.recentActivity.map((entry) => (
                  <tr key={entry.id}>
                    <td><When value={entry.createdAt} /></td>
                    <td>{entry.actor}</td>
                    <td>{entry.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Sem atividade.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
