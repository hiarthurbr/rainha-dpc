'use client';

import { useRouter } from 'next/navigation';
import { DeviceBadges, Loading, PageHead, Panel, When } from '@/components/ui';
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
        actions={<button type="button" className="ghost" onClick={() => void reload()}>Atualizar</button>}
      >
        {devices.length} cadastrado(s)
      </PageHead>
      <Panel>
        {devices.length ? (
          <table>
            <thead>
              <tr><th>Nome</th><th>Perfil</th><th>Modelo</th><th>Android</th><th>Estado</th><th>Último contato</th></tr>
            </thead>
            <tbody>
              {devices.map((device) => (
                <tr key={device.id} className="clickable" onClick={() => router.push(`/devices/${encodeURIComponent(device.id)}`)}>
                  <td>
                    {device.name}
                    {device.hasOverride ? <span className="small muted">  · override</span> : null}
                  </td>
                  <td>{device.profileName ?? 'Padrão'}</td>
                  <td>{[device.manufacturer, device.model].filter(Boolean).join(' ') || '—'}</td>
                  <td>{device.androidVersion ?? '—'}</td>
                  <td><DeviceBadges device={device} /></td>
                  <td><When value={device.lastSeenAt} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Nenhum dispositivo ainda. Gere um QR em &quot;Enrollment&quot; e provisione um aparelho.</p>
        )}
      </Panel>
    </>
  );
}
