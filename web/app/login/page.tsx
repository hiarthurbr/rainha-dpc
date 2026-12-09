'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Spinner } from '@heroui/react';
import { Notice, TextInput } from '@/components/ui';
import { api, errorText, setCsrf } from '@/lib/client';

export default function LoginPage() {
  const router = useRouter();
  const [setup, setSetup] = useState<{ needsSetup: boolean; setupEnabled: boolean } | null>(null);
  const [mode, setMode] = useState<'login' | 'setup'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Já entrou? Vai direto ao painel.
    api('GET', '/api/auth/me')
      .then(() => router.replace('/'))
      .catch(() => undefined);
    api<{ needsSetup: boolean; setupEnabled: boolean }>('GET', '/api/setup')
      .then((state) => {
        setSetup(state);
        if (state.needsSetup) setMode('setup');
      })
      .catch(() => undefined);
  }, [router]);

  async function login() {
    const result = await api<{ username: string; csrfToken: string }>('POST', '/api/auth/login', { username, password });
    setCsrf(result.csrfToken);
    router.replace('/');
  }

  async function createFirstAdmin() {
    if (password !== confirm) throw new Error('A confirmação da senha não confere.');
    await api('POST', '/api/setup', { username, password, setupToken });
    await login();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'setup') await createFirstAdmin();
      else await login();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const setupMode = mode === 'setup';
  return (
    <div className="grid min-h-screen flex-1 grid-cols-1 md:grid-cols-[1.1fr_1fr]">
      <section className="auth-hero flex min-h-[220px] flex-col justify-between p-7 text-white md:p-12" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.svg" alt="" className="h-auto w-[min(300px,70%)] brightness-0 invert" />
        <div>
          <div className="eyebrow !text-white/75">Gestão de dispositivos</div>
          <h1 className="max-w-[14ch] text-[26px] font-semibold leading-[1.1] tracking-tight md:text-4xl">Painel dos aparelhos da Rainha das Sete</h1>
          <p className="mt-3.5 max-w-[42ch] text-[15px] text-white/80">
            Políticas, aplicativos e comandos para os dispositivos Android da operação, em um só lugar.
          </p>
        </div>
      </section>
      <section className="flex items-center justify-center bg-surface p-8">
        <form onSubmit={submit} aria-labelledby="auth-title" className="flex w-full max-w-sm flex-col gap-4">
          <div>
            <h2 id="auth-title" className="text-[22px] font-semibold tracking-tight">
              {setupMode ? 'Criar primeiro administrador' : 'Entrar'}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {setupMode
                ? 'Ainda não há administradores. Use o SETUP_TOKEN definido nas variáveis de ambiente do projeto.'
                : 'Acesse com sua conta de administrador.'}
            </p>
          </div>
          <TextInput label="Usuário" autoComplete="username" isRequired value={username} onChange={setUsername} />
          <TextInput
            label="Senha"
            type="password"
            autoComplete={setupMode ? 'new-password' : 'current-password'}
            isRequired
            minLength={setupMode ? 12 : undefined}
            value={password}
            onChange={setPassword}
          />
          {setupMode ? (
            <>
              <TextInput label="Confirmar senha (mín. 12 caracteres)" type="password" autoComplete="new-password" isRequired value={confirm} onChange={setConfirm} />
              <TextInput label="Token de configuração" type="password" autoComplete="off" isRequired value={setupToken} onChange={setSetupToken} />
              {setup && !setup.setupEnabled ? (
                <Notice>SETUP_TOKEN não está definido neste projeto. Defina-o nas variáveis de ambiente e publique de novo.</Notice>
              ) : null}
            </>
          ) : null}
          <Button type="submit" fullWidth isPending={busy}>
            {({ isPending }) => (
              <>
                {isPending ? <Spinner color="current" size="sm" /> : null}
                {isPending ? 'Aguarde…' : setupMode ? 'Criar e entrar' : 'Entrar'}
              </>
            )}
          </Button>
          <div className="min-h-[1.2em] text-sm font-semibold text-danger" role="alert">{error}</div>
          {setup?.needsSetup && !setupMode ? (
            <Button type="button" variant="ghost" size="sm" onPress={() => setMode('setup')}>
              Criar primeiro administrador
            </Button>
          ) : null}
        </form>
      </section>
    </div>
  );
}
