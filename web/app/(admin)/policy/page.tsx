'use client';

import { useEffect, useState } from 'react';
import { ActionButton, Loading, PageHead, Panel, useToast, When } from '@/components/ui';
import { PolicyEditor } from '@/components/PolicyEditor';
import { api, useLoad } from '@/lib/client';
import type { Policy } from '@/lib/policy';
import { fromForm, toForm, type PolicyForm } from '@/lib/policy-form';

type GlobalPolicy = { policy: Policy; revision: string; updatedAt: string | null; updatedBy: string | null };

export default function GlobalPolicyPage() {
  const notify = useToast();
  const { data, error, reload } = useLoad<GlobalPolicy>('/api/policy');
  const [form, setForm] = useState<PolicyForm | null>(null);

  useEffect(() => {
    if (data) setForm(toForm(data.policy));
  }, [data]);

  if (!data || !form) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Política global">
        Revisão <span className="mono">{data.revision}</span>
        {data.updatedBy ? <> · alterada por {data.updatedBy} em <When value={data.updatedAt} /></> : ' · padrão (ainda não salva)'}
        <br />
        <span className="small">Vale para os aparelhos que não têm perfil. Para grupos com regras diferentes, crie um perfil.</span>
      </PageHead>
      <div className="grid">
        <PolicyEditor form={form} onChange={setForm} />
        <Panel title="Ações">
          <p className="muted small">
            Salvar cria uma nova revisão. Cada aparelho recebe a política na próxima sincronização, a menos que tenha um override.
          </p>
          <div className="actions">
            <ActionButton
              className="brand"
              onAction={async () => {
                const saved = await api<GlobalPolicy>('PUT', '/api/policy', fromForm(form));
                notify(`Política salva (revisão ${saved.revision}).`);
                await reload();
              }}
            >
              Salvar política global
            </ActionButton>
          </div>
        </Panel>
      </div>
    </>
  );
}
