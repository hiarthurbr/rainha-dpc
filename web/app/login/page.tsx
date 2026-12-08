'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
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
    <div className="auth">
      <section className="auth-hero" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.svg" alt="" />
        <div>
          <div className="eyebrow">Gestão de dispositivos</div>
          <h1>Painel dos aparelhos da Rainha das Sete</h1>
          <p>Políticas, aplicativos e comandos para os dispositivos Android da operação, em um só lugar.</p>
        </div>
      </section>
      <section className="auth-form">
        <form onSubmit={submit} aria-labelledby="auth-title">
          <h2 id="auth-title">{setupMode ? 'Criar primeiro administrador' : 'Entrar'}</h2>
          <p className="muted">
            {setupMode
              ? 'Ainda não há administradores. Use o SETUP_TOKEN definido nas variáveis de ambiente do projeto.'
              : 'Acesse com sua conta de administrador.'}
          </p>
          <label htmlFor="username">Usuário</label>
          <input id="username" type="text" autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} />
          <label htmlFor="password">Senha</label>
          <input
            id="password"
            type="password"
            autoComplete={setupMode ? 'new-password' : 'current-password'}
            required
            minLength={setupMode ? 12 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {setupMode ? (
            <>
              <label htmlFor="confirm">Confirmar senha (mín. 12 caracteres)</label>
              <input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <label htmlFor="setup-token">Token de configuração</label>
              <input id="setup-token" type="password" autoComplete="off" required value={setupToken} onChange={(e) => setSetupToken(e.target.value)} />
              {setup && !setup.setupEnabled ? (
                <p className="notice" style={{ marginTop: 12 }}>
                  SETUP_TOKEN não está definido neste projeto. Defina-o nas variáveis de ambiente e publique de novo.
                </p>
              ) : null}
            </>
          ) : null}
          <button type="submit" className="brand" disabled={busy}>
            {busy ? 'Aguarde…' : setupMode ? 'Criar e entrar' : 'Entrar'}
          </button>
          <div className="error" role="alert">{error}</div>
          {setup?.needsSetup && !setupMode ? (
            <p className="small"><button type="button" className="ghost small-btn" onClick={() => setMode('setup')}>Criar primeiro administrador</button></p>
          ) : null}
        </form>
      </section>
    </div>
  );
}
