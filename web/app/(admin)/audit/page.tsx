'use client';

import { Loading, PageHead, Panel, When } from '@/components/ui';
import { useLoad } from '@/lib/client';

export default function AuditPage() {
  const { data, error } = useLoad<{ entries: Array<{ id: number; actor: string; action: string; target: string | null; createdAt: string }> }>('/api/audit');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Auditoria">Últimas 200 ações administrativas e eventos de enrollment.</PageHead>
      <Panel>
        <table>
          <thead>
            <tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Alvo</th></tr>
          </thead>
          <tbody>
            {data.entries.map((entry) => (
              <tr key={entry.id}>
                <td><When value={entry.createdAt} /></td>
                <td>{entry.actor}</td>
                <td>{entry.action}</td>
                <td>{entry.target ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
