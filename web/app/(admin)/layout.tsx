'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActionButton, Loading } from '@/components/ui';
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
      <main className="mx-auto w-full max-w-6xl flex-1 p-6">
        <Loading error={error} />
      </main>
    );
  }

  return (
    <SessionContext.Provider value={session}>
      <header className="sticky top-0 z-10 border-b-[3px] border-accent bg-[#0d181d] text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-7 gap-y-2 px-5 py-2 md:flex-nowrap md:py-0">
          <Link href="/" className="flex items-center gap-3" aria-label="Rainha das Sete — início">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo.svg" alt="" className="block h-10 w-auto brightness-0 invert" />
            <span className="flex flex-col border-l border-white/25 pl-3 leading-tight">
              <strong className="text-[13px] font-semibold tracking-wide">Rainha das Sete</strong>
              <span className="text-[10px] uppercase tracking-[0.2em] text-white/60">Gestão de dispositivos</span>
            </span>
          </Link>
          <nav className="order-3 -mb-[3px] flex w-full flex-wrap gap-1 md:order-none md:w-auto md:flex-1" aria-label="Principal">
            {NAV.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                aria-current={isActive(pathname, href) ? 'page' : undefined}
                className={
                  'border-b-[3px] px-2.5 pb-2 pt-2 text-sm font-medium transition-colors md:pb-[19px] md:pt-[22px] ' +
                  (isActive(pathname, href) ? 'border-accent text-white' : 'border-transparent text-white/75 hover:text-white')
                }
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-white/75">
            <span>{session.username}</span>
            <ActionButton
              size="sm"
              variant="outline"
              className="border-white/35 text-white hover:bg-white/10"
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
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pb-16 pt-7" aria-live="polite">
        {children}
      </main>
      <footer className="p-5 text-center text-[11px] uppercase tracking-[0.14em] text-muted">Rainha das Sete · Dispositivos gerenciados</footer>
    </SessionContext.Provider>
  );
}
