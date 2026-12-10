'use client';

import { useMemo, useState } from 'react';
import { IconAlert } from '@/components/icons';
import { ActionButton, Badge, Muted, Notice, Panel, SelectInput, useToast } from '@/components/ui';
import { api } from '@/lib/client';

export type CatalogApp = {
  id: string;
  label: string;
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  size: number;
  sha256: string;
  storage: 'blob' | 'external';
  createdAt: string;
};
export type DeviceOption = { id: string; name: string; online: boolean };
export type Install = { deviceId: string; versionCode: number | null };

export const versionLabel = (app: Pick<CatalogApp, 'versionName' | 'versionCode'>) =>
  [app.versionName, app.versionCode !== null ? `código ${app.versionCode}` : null].filter(Boolean).join(' · ') || 'sem versão';

/** Mais nova primeiro: pelo código da versão; sem código, pela data de envio. */
export const byNewest = (a: CatalogApp, b: CatalogApp) => (b.versionCode ?? -1) - (a.versionCode ?? -1) || b.createdAt.localeCompare(a.createdAt);

/**
 * Implantação de uma versão do catálogo em aparelhos: atualização (a versão escolhida é mais nova) ou rollback (mais
 * velha que a instalada). O servidor decide o downgrade por aparelho; aqui o administrador escolhe versão e alvos.
 */
export function DeployPanel({
  versions,
  devices,
  installs,
  mode,
  onClose,
  onDone
}: {
  versions: CatalogApp[];
  devices: DeviceOption[];
  installs: Install[];
  mode: 'update' | 'rollback';
  onClose: () => void;
  onDone: () => Promise<unknown> | void;
}) {
  const notify = useToast();
  const sorted = useMemo(() => [...versions].sort(byNewest), [versions]);
  const installedBy = new Map(installs.map((item) => [item.deviceId, item.versionCode]));
  // Atualizar: a mais nova. Rollback: a imediatamente anterior à mais nova (o caso comum: voltar uma versão).
  const [targetId, setTargetId] = useState((mode === 'update' ? sorted[0] : sorted[1] ?? sorted[0]).id);
  const target = sorted.find((app) => app.id === targetId) ?? sorted[0];
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const stateOf = (deviceId: string) => {
    const installed = installedBy.get(deviceId);
    const has = installedBy.has(deviceId);
    if (has && installed !== null && installed !== undefined && target.versionCode !== null) {
      if (installed === target.versionCode) return 'same' as const;
      return installed > target.versionCode ? ('downgrade' as const) : ('upgrade' as const);
    }
    return has ? ('unknown' as const) : ('missing' as const);
  };

  // Padrão: os aparelhos que já têm o app e ainda não estão na versão escolhida.
  const defaults = devices.filter((device) => ['upgrade', 'downgrade', 'unknown'].includes(stateOf(device.id))).map((device) => device.id);
  const selected = chosen ?? new Set(defaults);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setChosen(next);
  };
  const rollbacks = [...selected].filter((id) => stateOf(id) === 'downgrade').length;

  const titles = { update: 'Atualizar aparelhos', rollback: 'Rollback para uma versão anterior' } as const;
  return (
    <Panel
      title={`${titles[mode]} · ${target.label}`}
      description={mode === 'update' ? 'Envia a versão escolhida para os aparelhos selecionados; a instalação é silenciosa.' : 'Escolha a versão para a qual voltar e os aparelhos que a receberão.'}
      actions={
        <button className="text-sm font-medium text-link hover:underline" onClick={onClose}>
          Fechar
        </button>
      }
      wide
    >
      <SelectInput
        label={mode === 'update' ? 'Versão a instalar' : 'Versão para o rollback'}
        value={target.id}
        onChange={(id) => {
          setTargetId(id);
          setChosen(null);
          setConfirmed(false);
        }}
        options={sorted.map((app, index) => ({ id: app.id, label: `${versionLabel(app)}${index === 0 ? ' (mais recente)' : ''}` }))}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">Aparelhos ({selected.size} selecionado(s))</span>
        <div className="flex flex-wrap gap-2 text-sm">
          <button className="font-medium text-link hover:underline" onClick={() => setChosen(new Set(defaults))}>Com o app instalado</button>
          <button className="font-medium text-link hover:underline" onClick={() => setChosen(new Set(devices.filter((d) => stateOf(d.id) !== 'same').map((d) => d.id)))}>Todos</button>
          <button className="font-medium text-link hover:underline" onClick={() => setChosen(new Set())}>Nenhum</button>
        </div>
      </div>

      {devices.length ? (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {devices.map((device) => {
            const state = stateOf(device.id);
            const installed = installedBy.get(device.id);
            const on = selected.has(device.id);
            return (
              <label key={device.id} className="pick" data-on={on && state !== 'same'} aria-disabled={state === 'same'} style={state === 'same' ? { opacity: 0.6, cursor: 'default' } : undefined}>
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--accent)]"
                  checked={on && state !== 'same'}
                  disabled={state === 'same'}
                  onChange={(event) => toggle(device.id, event.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-sm font-medium">{device.name}</strong>
                  <span className="block text-xs text-muted">
                    {state === 'missing' ? 'app não instalado' : installed !== null && installed !== undefined ? `instalado: código ${installed}` : 'instalado (versão não informada)'}
                    {device.online ? '' : ' · offline'}
                  </span>
                </span>
                {state === 'same' ? <Badge kind="ok">na versão</Badge> : null}
                {state === 'upgrade' ? <Badge kind="info">atualizar</Badge> : null}
                {state === 'downgrade' ? <Badge kind="warn">rollback</Badge> : null}
                {state === 'missing' ? <Badge>instalar</Badge> : null}
              </label>
            );
          })}
        </div>
      ) : (
        <Muted>Nenhum aparelho cadastrado.</Muted>
      )}

      {rollbacks > 0 ? (
        <Notice>
          <span className="flex items-start gap-2">
            <IconAlert className="mt-0.5 shrink-0" />
            <span>
              O Android não instala uma versão mais antiga por cima. Em {rollbacks} aparelho(s) o app atual será <strong>desinstalado antes</strong> e os dados dele nesse aparelho serão
              apagados.
            </span>
          </span>
        </Notice>
      ) : null}
      {rollbacks > 0 ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          Entendo e quero fazer o rollback.
        </label>
      ) : null}

      <div>
        <ActionButton
          isDisabled={selected.size === 0 || (rollbacks > 0 && !confirmed)}
          onAction={async () => {
            const result = await api<{ queued: number; rollbacks: number; skipped: Array<{ reason: string }> }>('POST', `/api/apps/${encodeURIComponent(target.id)}/deploy`, {
              deviceIds: [...selected],
              allowDowngrade: confirmed
            });
            notify(`${result.queued} aparelho(s) na fila${result.skipped.length ? `; ${result.skipped.length} ignorado(s)` : ''}. A instalação começa no próximo check-in.`);
            await onDone();
            onClose();
          }}
        >
          {mode === 'update' ? 'Enviar atualização' : 'Fazer rollback'} para {selected.size} aparelho(s)
        </ActionButton>
      </div>
    </Panel>
  );
}
