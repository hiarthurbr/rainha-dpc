'use client';

import { DataTable, Loading, PageHead, Panel, When } from '@/components/ui';
import { useLoad } from '@/lib/client';

export default function AuditPage() {
  const { data, error } = useLoad<{ entries: Array<{ id: number; actor: string; action: string; target: string | null; createdAt: string }> }>('/api/audit');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Auditoria" eyebrow="Sistema">Últimas 200 ações administrativas e eventos de enrollment.</PageHead>
      <Panel>
        <DataTable
          label="Auditoria"
          columns={['Quando', 'Quem', 'Ação', 'Alvo']}
          rows={data.entries.map((entry) => ({
            id: String(entry.id),
            cells: [<When key="w" value={entry.createdAt} />, entry.actor, entry.action, entry.target ?? '']
          }))}
        />
      </Panel>
    </>
  );
}
