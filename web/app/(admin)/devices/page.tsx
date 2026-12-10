'use client';

import { Button } from '@heroui/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { IconDevices, IconQr, IconRefresh, IconSearch } from '@/components/icons';
import { DataTable, DeviceBadges, EmptyState, Loading, PageHead, Panel, When } from '@/components/ui';
import { useLoad } from '@/lib/client';

type DeviceRow = {
  id: string;
  name: string;
  profileName: string | null;
  manufacturer: string | null;
  model: string | null;
  androidVersion: string | null;
  lastSeenAt: string | null;
  hasOverride: boolean;
  retired: boolean;
  online: boolean;
  inSync: boolean;
  localChanges: boolean;
};

type Filter = 'all' | 'online' | 'offline' | 'pending';
const FILTERS: Record<Filter, { label: string; test: (device: DeviceRow) => boolean }> = {
  all: { label: 'Todos', test: () => true },
  online: { label: 'Online', test: (device) => device.online && !device.retired },
  offline: { label: 'Offline', test: (device) => !device.online && !device.retired },
  pending: { label: 'Política pendente', test: (device) => !device.inSync && !device.retired }
};

export default function DevicesPage() {
  const router = useRouter();
  const { data, error, reload } = useLoad<{ devices: DeviceRow[] }>('/api/devices');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  if (!data) return <Loading error={error} />;
  const { devices } = data;
  const count = (f: Filter) => devices.filter(FILTERS[f].test).length;
  const needle = query.trim().toLowerCase();
  const shown = devices.filter(
    (device) =>
      FILTERS[filter].test(device) &&
      (!needle || [device.name, device.model, device.manufacturer, device.profileName].some((value) => value?.toLowerCase().includes(needle)))
  );
  return (
    <>
      <PageHead
        title="Dispositivos"
        actions={
          <>
            <Button variant="secondary" size="sm" onPress={() => void reload()}>
              <IconRefresh /> Atualizar
            </Button>
            <Link href="/enrollment" className="button button--primary button--sm">
              <IconQr /> Novo dispositivo
            </Link>
          </>
        }
      >
        {devices.length} cadastrado(s)
      </PageHead>
      <Panel>
        {devices.length ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
                {(Object.keys(FILTERS) as Filter[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={
                      'rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ' +
                      (filter === key ? 'border-accent bg-accent text-accent-foreground' : 'border-border bg-surface text-muted hover:border-field-border hover:text-foreground')
                    }
                  >
                    {FILTERS[key].label} <span className={filter === key ? 'opacity-80' : 'opacity-60'}>{count(key)}</span>
                  </button>
                ))}
              </div>
              <label className="relative block w-full sm:w-72">
                <span className="sr-only">Buscar dispositivo</span>
                <IconSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-muted" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar por nome, modelo ou perfil"
                  className="w-full rounded-lg border border-field-border bg-surface py-2 pl-9 pr-3 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
                />
              </label>
            </div>
            {shown.length ? (
              <DataTable
                label="Dispositivos"
                columns={['Nome', 'Perfil', 'Modelo', 'Android', 'Estado', 'Último contato']}
                onRowAction={(id) => router.push(`/devices/${encodeURIComponent(id)}`)}
                rows={shown.map((device) => ({
                  id: device.id,
                  cells: [
                    <span key="n" className="font-medium">
                      {device.name}
                      {device.hasOverride ? <span className="text-xs font-normal text-muted"> · override</span> : null}
                    </span>,
                    device.profileName ?? 'Padrão',
                    [device.manufacturer, device.model].filter(Boolean).join(' ') || '—',
                    device.androidVersion ?? '—',
                    <DeviceBadges key="b" device={device} />,
                    <When key="w" value={device.lastSeenAt} />
                  ]
                }))}
              />
            ) : (
              <p className="py-6 text-center text-sm text-muted">Nenhum dispositivo corresponde ao filtro.</p>
            )}
          </>
        ) : (
          <EmptyState
            icon={<IconDevices />}
            title="Nenhum dispositivo ainda"
            action={
              <Link href="/enrollment" className="button button--primary button--sm">
                <IconQr /> Gerar QR de enrollment
              </Link>
            }
          >
            Gere um QR em Enrollment e provisione um aparelho para vê-lo aqui.
          </EmptyState>
        )}
      </Panel>
    </>
  );
}
