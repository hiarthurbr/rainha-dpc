'use client';

import type { PolicyForm } from '@/lib/policy-form';
import { Muted, Panel, TextAreaInput, TextInput, Toggle } from '@/components/ui';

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
        <Muted>Um nome de pacote por linha (ex.: com.android.chrome). O launcher de casa e o próprio DPC são sempre mantidos.</Muted>
        <TextAreaInput label="Pacotes permitidos" mono rows={9} value={form.allowed} onChange={(value) => set('allowed', value)} />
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
