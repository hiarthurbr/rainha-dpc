'use client';

import type { PolicyForm } from '@/lib/policy-form';
import { ActionButton, Muted, Panel, TextAreaInput, TextInput, Toggle } from '@/components/ui';
import { lines, useLoad } from '@/lib/client';

type Suggestions = {
  defaults: string[];
  catalog: Array<{ packageName: string; label: string }>;
  seen: Array<{ packageName: string; devices: number }>;
};

const TOGGLES: Array<[keyof PolicyForm & string, string, string]> = [
  ['blockUnlistedApps', 'Bloquear todos os aplicativos fora da lista', 'Oculta do aparelho qualquer app que não esteja na lista acima (inclusive os de sistema com ícone). Recomendado.'],
  ['kioskMode', 'Modo quiosque (lock task)', 'Trava o aparelho nos apps permitidos. Só vale com a barra de status desabilitada: o Android não mostra as configurações rápidas em lock task, então com a barra liberada o aparelho deixa de ser travado (a lista de apps permitidos continua valendo).'],
  ['disableStatusBar', 'Desabilitar barra de status e painel de notificações', 'Desmarcado, o aparelho libera a barra de status, as notificações e as configurações rápidas (Wi-Fi etc.) e o modo quiosque deixa de travar a tela.'],
  ['restrictSystemSettings', 'Bloquear configurações críticas', 'Impede reset de fábrica (DISALLOW_FACTORY_RESET), modo de segurança, novos usuários, contas, data/hora e desinstalação. O app Configurações e o Wi-Fi continuam acessíveis; desmarcar libera também essas alterações.'],
  ['allowLocalChanges', 'Permitir alterações locais na tela de administração', 'Se desmarcado, o administrador local não consegue alterar a política do aparelho.'],
  ['autoUpdateApp', 'Atualizar o app Rainha DPC automaticamente', 'O aparelho baixa e instala sozinho a versão mais recente publicada pelo CI. Desmarque para manter a versão atual (por exemplo, em um perfil de testes).']
];

/** Formulário de uma política completa. Usado pela política global e pelas páginas de perfil. */
export function PolicyEditor({ form, onChange }: { form: PolicyForm; onChange: (next: PolicyForm) => void }) {
  const set = <K extends keyof PolicyForm>(key: K, value: PolicyForm[K]) => onChange({ ...form, [key]: value });
  const suggestions = useLoad<Suggestions>('/api/packages').data;
  const current = new Set(lines(form.allowed));
  const addPackages = (packages: string[]) => set('allowed', [...new Set([...lines(form.allowed), ...packages])].sort().join('\n'));
  const options = new Map<string, string>();
  for (const packageName of suggestions?.defaults ?? []) options.set(packageName, packageName);
  for (const app of suggestions?.catalog ?? []) options.set(app.packageName, `${app.label} (${app.packageName})`);
  for (const app of suggestions?.seen ?? []) if (!options.has(app.packageName)) options.set(app.packageName, app.packageName);
  const missingDefaults = (suggestions?.defaults ?? []).filter((packageName) => !current.has(packageName));
  return (
    <>
      <Panel title="Aplicativos permitidos">
        <Muted>Um nome de pacote por linha (ex.: com.android.chrome). O launcher de casa e o próprio DPC são sempre mantidos.</Muted>
        <TextAreaInput label="Pacotes permitidos" mono rows={9} value={form.allowed} onChange={(value) => set('allowed', value)} />
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton size="sm" variant="secondary" isDisabled={!missingDefaults.length} onAction={() => addPackages(suggestions?.defaults ?? [])}>
            Adicionar apps padrão
          </ActionButton>
          <span className="text-xs text-muted">com.android.launcher3, com.rscja.infowedge, com.rscja.scanner</span>
        </div>
        {options.size ? (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Sugestões (apps do catálogo e instalados nos aparelhos)</span>
            <div className="flex flex-wrap gap-2">
              {[...options].filter(([packageName]) => !current.has(packageName)).map(([packageName, label]) => (
                <button
                  key={packageName}
                  type="button"
                  title={packageName}
                  onClick={() => addPackages([packageName])}
                  className="rounded-full border border-border bg-surface px-3 py-1 font-mono text-xs text-foreground transition-colors hover:border-accent hover:bg-accent/5 hover:text-accent"
                >
                  + {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </Panel>
      <Panel title="Controles">
        {TOGGLES.map(([key, title, help]) => (
          <Toggle key={key} title={title} help={help || undefined} checked={form[key] as boolean} onChange={(checked) => set(key, checked as never)} />
        ))}
        <TextInput
          label="Intervalo de check-in (minutos, 15 a 1440)"
          type="number"
          inputProps={{ min: 15, max: 1440 }}
          value={form.interval}
          onChange={(value) => set('interval', value)}
        />
      </Panel>
      <Panel title="Chrome">
        <TextInput label="Página inicial (https)" type="url" inputProps={{ placeholder: 'https://portal.exemplo.com' }} value={form.homepage} onChange={(value) => set('homepage', value)} />
        <TextAreaInput label="Bloquear URLs (um padrão por linha)" mono value={form.blocklist} onChange={(value) => set('blocklist', value)} />
        <TextAreaInput label="Exceções (um padrão por linha)" mono value={form.allowlist} onChange={(value) => set('allowlist', value)} />
        <Toggle title="Desabilitar modo anônimo" checked={form.incognito} onChange={(checked) => set('incognito', checked)} />
      </Panel>
    </>
  );
}
