'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { IconAlert, IconDevices, IconEdit, IconInbox, IconLayers, IconPlus, IconQr, IconRefresh, IconUsers, IconWifi, IconWifiOff } from '@/components/icons';
import { DataTable, DeviceBadges, EmptyState, Grid, Loading, PageHead, Panel, When } from '@/components/ui';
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

const TONES = {
  neutral: 'bg-default text-foreground',
  ok: 'bg-success/15 text-success',
  warn: 'bg-warning/20 text-[oklch(0.5_0.12_70)]',
  brand: 'bg-accent/10 text-accent'
} as const;

function Tile({ label, value, href, icon, tone = 'neutral', hint }: { label: string; value: number; href: string; icon: ReactNode; tone?: keyof typeof TONES; hint?: string }) {
  return (
    <Link
      href={href}
      className="panel group flex items-center gap-4 rounded-[14px] bg-surface p-4 outline-none transition hover:-translate-y-0.5 hover:border-accent/40 focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className={`grid size-12 shrink-0 place-items-center rounded-xl text-2xl ${TONES[tone]}`}>{icon}</span>
      <span className="min-w-0">
        <strong className="block text-[28px] font-semibold leading-none tracking-tight">{value}</strong>
        <span className="mt-1 block truncate text-[13px] text-muted">{label}</span>
        {hint ? <span className="block truncate text-[11px] text-muted/80">{hint}</span> : null}
      </span>
    </Link>
  );
}

export default function OverviewPage() {
  const router = useRouter();
  const { data, error, reload } = useLoad<Summary>('/api/summary');
  if (!data) return <Loading error={error} />;
  const onlinePct = data.devices ? Math.round((data.online / data.devices) * 100) : 0;
  const attention = data.offline + data.outOfSync + data.withLocalChanges;

  return (
    <>
      <PageHead
        title="Visão geral"
        actions={
          <>
            <button className="button button--secondary button--sm" onClick={() => void reload()}>
              <IconRefresh /> Atualizar
            </button>
            <Link href="/enrollment" className="button button--primary button--sm">
              <IconPlus /> Novo dispositivo
            </Link>
          </>
        }
      >
        Situação da frota. Online = contato nos últimos 60 minutos.
      </PageHead>

      <section className="auth-hero relative mb-5 overflow-hidden rounded-[18px] p-6 text-white md:p-8">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-6">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70">Frota</div>
            <div className="mt-1 flex items-baseline gap-3">
              <strong className="text-5xl font-semibold tracking-tight">{data.online}</strong>
              <span className="text-lg text-white/75">de {data.devices} online</span>
            </div>
            <div className="mt-4 h-2 w-[min(360px,70vw)] overflow-hidden rounded-full bg-black/25" role="progressbar" aria-valuenow={onlinePct} aria-valuemin={0} aria-valuemax={100} aria-label="Aparelhos online">
              <div className="h-full rounded-full bg-white transition-all" style={{ width: `${onlinePct}%` }} />
            </div>
            <p className="mt-3 text-sm text-white/80">
              {data.devices === 0
                ? 'Nenhum aparelho ainda. Gere um QR em Enrollment para começar.'
                : attention === 0
                  ? 'Tudo em ordem: todos os aparelhos estão online e com a política em dia.'
                  : `${attention} ponto(s) pedem atenção: aparelhos offline, política pendente ou alterações locais.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/enrollment" className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-[13px] font-semibold text-[#8c0b13] transition hover:bg-white/90">
              <IconQr /> Gerar QR de enrollment
            </Link>
            <Link href="/policy" className="inline-flex items-center gap-2 rounded-lg border border-white/40 px-4 py-2.5 text-[13px] font-semibold text-white transition hover:bg-white/10">
              <IconEdit /> Editar política global
            </Link>
          </div>
        </div>
      </section>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Tile label="Dispositivos" value={data.devices} href="/devices" icon={<IconDevices />} tone="brand" />
        <Tile label="Online" value={data.online} href="/devices" icon={<IconWifi />} tone="ok" />
        <Tile label="Offline" value={data.offline} href="/devices" icon={<IconWifiOff />} tone={data.offline ? 'warn' : 'neutral'} />
        <Tile label="Política pendente" value={data.outOfSync} href="/devices" icon={<IconRefresh />} tone={data.outOfSync ? 'warn' : 'neutral'} hint="ainda não aplicada no aparelho" />
        <Tile label="Alterações locais" value={data.withLocalChanges} href="/devices" icon={<IconAlert />} tone={data.withLocalChanges ? 'warn' : 'neutral'} hint="feitas na tela do aparelho" />
        <Tile label="Perfis de política" value={data.profiles} href="/profiles" icon={<IconLayers />} hint={`${data.pendingEnrollments} QR aguardando uso`} />
      </div>

      <Grid>
        <Panel title="Contatos recentes" description="Últimos aparelhos que falaram com o servidor." actions={<Link href="/devices" className="text-sm font-medium text-link hover:underline">Ver todos</Link>}>
          {data.recentDevices.length ? (
            <DataTable
              label="Contatos recentes"
              columns={['Nome', 'Perfil', 'Estado', 'Último contato']}
              onRowAction={(id) => router.push(`/devices/${encodeURIComponent(id)}`)}
              rows={data.recentDevices.map((device) => ({
                id: device.id,
                cells: [<strong key="n" className="font-medium">{device.name}</strong>, device.profileName ?? 'Padrão', <DeviceBadges key="b" device={device} />, <When key="w" value={device.lastSeenAt} />]
              }))}
            />
          ) : (
            <EmptyState
              icon={<IconUsers />}
              title="Nenhum dispositivo ainda"
              action={
                <Link href="/enrollment" className="button button--primary button--sm">
                  <IconQr /> Gerar QR de enrollment
                </Link>
              }
            >
              Gere um QR, escaneie na tela de boas-vindas do aparelho e ele aparecerá aqui.
            </EmptyState>
          )}
        </Panel>
        <Panel title="Atividade recente" description="O que foi feito no painel e pelos aparelhos." actions={<Link href="/audit" className="text-sm font-medium text-link hover:underline">Auditoria</Link>}>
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
            <EmptyState icon={<IconInbox />} title="Sem atividade">
              As ações do painel e dos aparelhos aparecem aqui.
            </EmptyState>
          )}
        </Panel>
      </Grid>
    </>
  );
}
