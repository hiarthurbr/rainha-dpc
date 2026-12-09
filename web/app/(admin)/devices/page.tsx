'use client';

import { Button } from '@heroui/react';
import { useRouter } from 'next/navigation';
import { DataTable, DeviceBadges, Loading, Muted, PageHead, Panel, When } from '@/components/ui';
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

export default function DevicesPage() {
  const router = useRouter();
  const { data, error, reload } = useLoad<{ devices: DeviceRow[] }>('/api/devices');
  if (!data) return <Loading error={error} />;
  const { devices } = data;
  return (
    <>
      <PageHead
        title="Dispositivos"
        actions={
          <Button variant="secondary" size="sm" onPress={() => void reload()}>
            Atualizar
          </Button>
        }
      >
        {devices.length} cadastrado(s)
      </PageHead>
      <Panel>
        {devices.length ? (
          <DataTable
            label="Dispositivos"
            columns={['Nome', 'Perfil', 'Modelo', 'Android', 'Estado', 'Último contato']}
            onRowAction={(id) => router.push(`/devices/${encodeURIComponent(id)}`)}
            rows={devices.map((device) => ({
              id: device.id,
              cells: [
                <span key="n">
                  {device.name}
                  {device.hasOverride ? <span className="text-xs text-muted"> · override</span> : null}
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
          <Muted>Nenhum dispositivo ainda. Gere um QR em &quot;Enrollment&quot; e provisione um aparelho.</Muted>
        )}
      </Panel>
    </>
  );
}
