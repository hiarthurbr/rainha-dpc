'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { IconLayers } from '@/components/icons';
import { ActionButton, DataTable, EmptyState, Grid, Loading, Muted, PageHead, Panel, TextInput, useToast, When } from '@/components/ui';
import { api, useLoad } from '@/lib/client';

type ProfileRow = {
  id: string;
  name: string;
  description: string;
  deviceCount: number;
  revision: string;
  updatedAt: string;
  policy: { allowedPackages: string[] };
};

export default function ProfilesPage() {
  const router = useRouter();
  const notify = useToast();
  const { data, error } = useLoad<{ profiles: ProfileRow[] }>('/api/profiles');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  if (!data) return <Loading error={error} />;
  const { profiles } = data;
  return (
    <>
      <PageHead title="Perfis">
        Um perfil é uma política com nome (por exemplo, &quot;Caixa&quot; ou &quot;Estoque&quot;) que vários aparelhos podem seguir. Aparelhos sem perfil
        seguem a política global.
      </PageHead>
      <Grid>
        <Panel title="Novo perfil">
          <TextInput label="Nome" maxLength={80} inputProps={{ placeholder: 'Ex.: Caixa, Estoque, Quiosque' }} value={name} onChange={setName} />
          <TextInput label="Descrição" maxLength={300} inputProps={{ placeholder: 'Para que serve este perfil (opcional)' }} value={description} onChange={setDescription} />
          <div>
            <ActionButton
              onAction={async () => {
                const created = await api<{ id: string }>('POST', '/api/profiles', { name, description });
                notify('Perfil criado como cópia da política global. Ajuste as regras abaixo.');
                router.push(`/profiles/${encodeURIComponent(created.id)}`);
              }}
            >
              Criar perfil
            </ActionButton>
          </div>
        </Panel>
        <Panel wide title="Perfis" description="Clique em um perfil para editar a política dele.">
          {profiles.length ? (
            <DataTable
              label="Perfis"
              columns={['Perfil', 'Descrição', 'Aparelhos', 'Apps permitidos', 'Revisão', 'Atualizado']}
              onRowAction={(id) => router.push(`/profiles/${encodeURIComponent(id)}`)}
              rows={profiles.map((profile) => ({
                id: profile.id,
                cells: [
                  profile.name,
                  profile.description || '—',
                  profile.deviceCount,
                  profile.policy.allowedPackages.length,
                  <code key="r" className="text-xs">{profile.revision}</code>,
                  <When key="u" value={profile.updatedAt} />
                ]
              }))}
            />
          ) : (
            <EmptyState icon={<IconLayers />} title="Nenhum perfil ainda">Crie um perfil para dar regras diferentes a grupos de aparelhos.</EmptyState>
          )}
        </Panel>
      </Grid>
    </>
  );
}
