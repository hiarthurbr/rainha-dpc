'use client';

import { Card } from '@heroui/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable, DeviceBadges, Grid, Loading, Muted, PageHead, Panel, When } from '@/components/ui';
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

const TILE_TONE = {
  '': { bar: 'border-t-foreground', value: '' },
  ok: { bar: 'border-t-success', value: 'text-success' },
  warn: { bar: 'border-t-warning', value: 'text-warning' }
} as const;

function Tile({ label, value, href, kind = '' }: { label: string; value: number; href: string; kind?: keyof typeof TILE_TONE }) {
  const tone = TILE_TONE[kind];
  return (
    <Link href={href} className="block rounded-[var(--radius)] outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <Card className={`gap-1 border-t-[3px] transition-colors hover:border-t-accent ${tone.bar}`}>
        <strong className={`text-3xl font-semibold leading-none tracking-tight ${tone.value}`}>{value}</strong>
        <span className="text-[11px] uppercase tracking-[0.12em] text-muted">{label}</span>
      </Card>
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
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Tile label="Dispositivos" value={data.devices} href="/devices" />
        <Tile label="Online" value={data.online} href="/devices" kind="ok" />
        <Tile label="Offline" value={data.offline} href="/devices" kind={data.offline ? 'warn' : ''} />
        <Tile label="Política pendente" value={data.outOfSync} href="/devices" kind={data.outOfSync ? 'warn' : ''} />
        <Tile label="Alterações locais" value={data.withLocalChanges} href="/devices" kind={data.withLocalChanges ? 'warn' : ''} />
        <Tile label="Perfis" value={data.profiles} href="/profiles" />
        <Tile label="Enrollments ativos" value={data.pendingEnrollments} href="/enrollment" />
      </div>
      <Grid>
        <Panel title="Contatos recentes">
          {data.recentDevices.length ? (
            <DataTable
              label="Contatos recentes"
              columns={['Nome', 'Perfil', 'Estado', 'Último contato']}
              onRowAction={(id) => router.push(`/devices/${encodeURIComponent(id)}`)}
              rows={data.recentDevices.map((device) => ({
                id: device.id,
                cells: [device.name, device.profileName ?? 'Padrão', <DeviceBadges key="b" device={device} />, <When key="w" value={device.lastSeenAt} />]
              }))}
            />
          ) : (
            <Muted>Nenhum dispositivo ainda. Gere um QR em &quot;Enrollment&quot;.</Muted>
          )}
        </Panel>
        <Panel title="Atividade recente">
          {data.recentActivity.length ? (
            <DataTable
              label="Atividade recente"
              columns={['Quando', 'Quem', 'Ação']}
              rows={data.recentActivity.map((entry) => ({
                id: String(entry.id),
                cells: [<When key="w" value={entry.createdAt} />, entry.actor, entry.action]
              }))}
            />
          ) : (
            <Muted>Sem atividade.</Muted>
          )}
        </Panel>
      </Grid>
    </>
  );
}
