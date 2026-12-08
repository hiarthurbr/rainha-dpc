'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActionButton, Loading, ToastProvider } from '@/components/ui';
import { api, ApiError, errorText, setCsrf } from '@/lib/client';

const NAV: Array<[string, string]> = [
  ['/', 'Visão geral'],
  ['/devices', 'Dispositivos'],
  ['/profiles', 'Perfis'],
  ['/enrollment', 'Enrollment'],
  ['/policy', 'Política global'],
  ['/apps', 'Aplicativos'],
  ['/audit', 'Auditoria']
];

const SessionContext = createContext<{ username: string } | null>(null);
export const useSession = () => useContext(SessionContext);

function isActive(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<{ username: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ username: string; csrfToken: string }>('GET', '/api/auth/me')
      .then((me) => {
        if (cancelled) return;
        setCsrf(me.csrfToken);
        setSession({ username: me.username });
      })
      .catch((e) => {
        // 401: o cliente já redireciona para /login; qualquer outro erro é mostrado.
        if (!cancelled && !(e instanceof ApiError && e.status === 401)) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!session) {
    return (
      <main className="view">
        <Loading error={error} />
      </main>
    );
  }

  return (
    <ToastProvider>
      <SessionContext.Provider value={session}>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand" aria-label="Rainha das Sete — início">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo.svg" alt="" />
              <span className="brand-name">
                <strong>Rainha das Sete</strong>
                <span>Gestão de dispositivos</span>
              </span>
            </Link>
            <nav className="nav" aria-label="Principal">
              {NAV.map(([href, label]) => (
                <Link key={href} href={href} className={isActive(pathname, href) ? 'active' : undefined}>
                  {label}
                </Link>
              ))}
            </nav>
            <div className="session">
              <span>{session.username}</span>
              <ActionButton
                className="ghost"
                onAction={async () => {
                  await api('POST', '/api/auth/logout', {});
                  setCsrf('');
                  router.replace('/login');
                }}
              >
                Sair
              </ActionButton>
            </div>
          </div>
        </header>
        <main className="view" aria-live="polite">
          {children}
        </main>
        <footer className="footer">Rainha das Sete · Dispositivos gerenciados</footer>
      </SessionContext.Provider>
    </ToastProvider>
  );
}
