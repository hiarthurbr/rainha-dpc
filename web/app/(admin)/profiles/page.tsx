'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ActionButton, Loading, PageHead, Panel, useToast, When } from '@/components/ui';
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
      <div className="grid">
        <Panel title="Novo perfil">
          <label htmlFor="profile-name">Nome</label>
          <input id="profile-name" type="text" maxLength={80} placeholder="Ex.: Caixa, Estoque, Quiosque" value={name} onChange={(e) => setName(e.target.value)} />
          <label htmlFor="profile-description">Descrição</label>
          <input id="profile-description" type="text" maxLength={300} placeholder="Para que serve este perfil (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <div className="actions">
            <ActionButton
              className="brand"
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
        <Panel wide>
          {profiles.length ? (
            <table>
              <thead>
                <tr><th>Perfil</th><th>Descrição</th><th>Aparelhos</th><th>Apps permitidos</th><th>Revisão</th><th>Atualizado</th></tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <tr key={profile.id} className="clickable" onClick={() => router.push(`/profiles/${encodeURIComponent(profile.id)}`)}>
                    <td>{profile.name}</td>
                    <td>{profile.description || '—'}</td>
                    <td>{profile.deviceCount}</td>
                    <td>{profile.policy.allowedPackages.length}</td>
                    <td><code className="small">{profile.revision}</code></td>
                    <td><When value={profile.updatedAt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhum perfil ainda.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
