'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ActionButton, BackLink, Grid, Loading, Muted, PageHead, Panel, TextInput, useToast, When } from '@/components/ui';
import { PolicyEditor } from '@/components/PolicyEditor';
import { api, useLoad } from '@/lib/client';
import type { Policy } from '@/lib/policy';
import { fromForm, toForm, type PolicyForm } from '@/lib/policy-form';

type Profile = {
  id: string;
  name: string;
  description: string;
  policy: Policy;
  revision: string;
  deviceCount: number;
  updatedAt: string;
  updatedBy: string | null;
};

export default function ProfilePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const notify = useToast();
  const path = `/api/profiles/${encodeURIComponent(id)}`;
  const { data, error, reload } = useLoad<Profile>(path);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [form, setForm] = useState<PolicyForm | null>(null);

  useEffect(() => {
    if (!data) return;
    setName(data.name);
    setDescription(data.description);
    setForm(toForm(data.policy));
  }, [data]);

  if (!data || !form) return <Loading error={error} />;
  return (
    <>
      <PageHead title={data.name} actions={<BackLink href="/profiles" />}>
        {data.deviceCount} aparelho(s) · revisão <span className="mono">{data.revision}</span>
        {data.updatedBy ? <> · alterado por {data.updatedBy} em <When value={data.updatedAt} /></> : null}
      </PageHead>
      <Grid>
        <Panel title="Identificação">
          <TextInput label="Nome" maxLength={80} value={name} onChange={setName} />
          <TextInput label="Descrição" maxLength={300} value={description} onChange={setDescription} />
        </Panel>
        <PolicyEditor form={form} onChange={setForm} />
        <Panel title="Ações">
          <Muted>
            Salvar envia a nova política aos aparelhos deste perfil no próximo check-in. Para excluir, mova antes os aparelhos para outro perfil.
          </Muted>
          <div className="flex flex-wrap gap-3">
            <ActionButton
              onAction={async () => {
                const saved = await api<Profile>('PUT', path, { name, description, policy: fromForm(form) });
                notify(`Perfil salvo (revisão ${saved.revision}).`);
                await reload();
              }}
            >
              Salvar perfil
            </ActionButton>
            <ActionButton
              variant="danger"
              onAction={async () => {
                if (!confirm(`Excluir o perfil "${data.name}"? Enrollments pendentes que usam este perfil serão revogados.`)) return;
                await api('DELETE', path);
                notify('Perfil excluído.');
                router.push('/profiles');
              }}
            >
              Excluir perfil
            </ActionButton>
          </div>
        </Panel>
      </Grid>
    </>
  );
}
