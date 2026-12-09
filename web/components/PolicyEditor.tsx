'use client';

import type { PolicyForm } from '@/lib/policy-form';
import { Panel } from '@/components/ui';

const TOGGLES: Array<[keyof PolicyForm & string, string, string]> = [
  ['blockUnlistedApps', 'Bloquear todos os aplicativos fora da lista', 'Oculta do aparelho qualquer app que não esteja na lista acima (inclusive os de sistema com ícone). Recomendado.'],
  ['kioskMode', 'Modo quiosque (lock task)', 'Só os apps permitidos podem ser abertos em primeiro plano.'],
  ['disableStatusBar', 'Desabilitar barra de status e painel de notificações', ''],
  ['restrictSystemSettings', 'Bloquear configurações críticas', 'Impede reset de fábrica (DISALLOW_FACTORY_RESET), modo de segurança, novos usuários, contas, data/hora e desinstalação. O app Configurações e o Wi-Fi continuam acessíveis; desmarcar libera também essas alterações.'],
  ['allowLocalChanges', 'Permitir alterações locais na tela de administração', 'Se desmarcado, o administrador local não consegue alterar a política do aparelho.'],
  ['autoUpdateApp', 'Atualizar o app Rainha DPC automaticamente', 'O aparelho baixa e instala sozinho a versão mais recente publicada pelo CI. Desmarque para manter a versão atual (por exemplo, em um perfil de testes).']
];

/** Formulário de uma política completa. Usado pela política global e pelas páginas de perfil. */
export function PolicyEditor({ form, onChange }: { form: PolicyForm; onChange: (next: PolicyForm) => void }) {
  const set = <K extends keyof PolicyForm>(key: K, value: PolicyForm[K]) => onChange({ ...form, [key]: value });
  return (
    <>
      <Panel title="Aplicativos permitidos">
        <p className="muted small">
          Um nome de pacote por linha (ex.: com.android.chrome). O launcher de casa e o próprio DPC são sempre mantidos.
        </p>
        <textarea
          className="mono"
          rows={9}
          spellCheck={false}
          aria-label="Aplicativos permitidos"
          value={form.allowed}
          onChange={(event) => set('allowed', event.target.value)}
        />
      </Panel>
      <Panel title="Controles">
        {TOGGLES.map(([key, title, help]) => (
          <label className="check" key={key}>
            <input type="checkbox" checked={form[key] as boolean} onChange={(event) => set(key, event.target.checked as never)} />
            <span>
              {title}
              {help ? <span className="small muted"> — {help}</span> : null}
            </span>
          </label>
        ))}
        <label htmlFor="interval">Intervalo de check-in (minutos, 15 a 1440)</label>
        <input
          id="interval"
          type="number"
          min={15}
          max={1440}
          value={form.interval}
          onChange={(event) => set('interval', event.target.value)}
        />
      </Panel>
      <Panel title="Chrome">
        <label htmlFor="homepage">Página inicial (https)</label>
        <input
          id="homepage"
          type="url"
          placeholder="https://portal.exemplo.com"
          value={form.homepage}
          onChange={(event) => set('homepage', event.target.value)}
        />
        <label htmlFor="blocklist">Bloquear URLs (um padrão por linha)</label>
        <textarea id="blocklist" className="mono" rows={4} spellCheck={false} value={form.blocklist} onChange={(event) => set('blocklist', event.target.value)} />
        <label htmlFor="allowlist">Exceções (um padrão por linha)</label>
        <textarea id="allowlist" className="mono" rows={4} spellCheck={false} value={form.allowlist} onChange={(event) => set('allowlist', event.target.value)} />
        <label className="check">
          <input type="checkbox" checked={form.incognito} onChange={(event) => set('incognito', event.target.checked)} />
          <span>Desabilitar modo anônimo</span>
        </label>
      </Panel>
    </>
  );
}
