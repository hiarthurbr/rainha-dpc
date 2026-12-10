'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  IconBox,
  IconClose,
  IconDevices,
  IconHome,
  IconLayers,
  IconLogout,
  IconMenu,
  IconQr,
  IconScroll,
  IconShield
} from '@/components/icons';
import { Loading } from '@/components/ui';
import { api, ApiError, errorText, setCsrf } from '@/lib/client';

type NavItem = { href: string; label: string; icon: (props: { className?: string }) => ReactNode };
const NAV: Array<{ group: string; items: NavItem[] }> = [
  {
    group: 'Operação',
    items: [
      { href: '/', label: 'Visão geral', icon: IconHome },
      { href: '/devices', label: 'Dispositivos', icon: IconDevices },
      { href: '/enrollment', label: 'Enrollment', icon: IconQr }
    ]
  },
  {
    group: 'Configuração',
    items: [
      { href: '/profiles', label: 'Perfis', icon: IconLayers },
      { href: '/policy', label: 'Política global', icon: IconShield },
      { href: '/apps', label: 'Aplicativos', icon: IconBox }
    ]
  },
  { group: 'Sistema', items: [{ href: '/audit', label: 'Auditoria', icon: IconScroll }] }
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
  const [open, setOpen] = useState(false);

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

  // Ao navegar no celular, fecha o menu.
  useEffect(() => setOpen(false), [pathname]);

  if (!session) {
    return (
      <main className="mx-auto w-full max-w-6xl flex-1 p-6">
        <Loading error={error} />
      </main>
    );
  }

  const current = NAV.flatMap((group) => group.items).find((item) => isActive(pathname, item.href));

  return (
    <SessionContext.Provider value={session}>
      <div className="flex min-h-screen flex-1">
        {open ? <button aria-label="Fechar menu" className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setOpen(false)} /> : null}

        <aside
          className={
            'fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col bg-[#0d181d] text-white transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ' +
            (open ? 'translate-x-0' : '-translate-x-full')
          }
        >
          <div className="flex items-center justify-between px-6 pb-5 pt-6">
            <Link href="/" className="flex flex-col gap-2" aria-label="Rainha das Sete — início">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo.svg" alt="" className="block h-11 w-auto self-start brightness-0 invert" />
              <span className="text-[10px] font-medium uppercase tracking-[0.22em] text-white/55">Gestão de dispositivos</span>
            </Link>
            <button className="grid size-9 place-items-center rounded-lg text-xl text-white/70 hover:bg-white/10 lg:hidden" aria-label="Fechar menu" onClick={() => setOpen(false)}>
              <IconClose />
            </button>
          </div>
          <div className="mx-6 h-[3px] w-10 rounded-full bg-accent" />

          <nav className="mt-6 flex-1 overflow-y-auto px-3" aria-label="Principal">
            {NAV.map((group) => (
              <div key={group.group} className="mb-5">
                <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">{group.group}</div>
                <ul className="flex flex-col gap-0.5">
                  {group.items.map(({ href, label, icon: Icon }) => {
                    const active = isActive(pathname, href);
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          aria-current={active ? 'page' : undefined}
                          className={
                            'group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors ' +
                            (active ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white')
                          }
                        >
                          {active ? <span className="absolute -left-3 top-2 bottom-2 w-1 rounded-r-full bg-accent" /> : null}
                          <Icon className={'text-[19px] ' + (active ? 'text-white' : 'text-white/55 group-hover:text-white/80')} />
                          {label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="m-3 flex items-center gap-3 rounded-xl bg-white/[0.06] p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold uppercase">{session.username.slice(0, 1)}</span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-sm font-medium">{session.username}</div>
              <div className="text-[11px] text-white/50">Administrador</div>
            </div>
            <button
              className="grid size-9 place-items-center rounded-lg text-lg text-white/70 hover:bg-white/10 hover:text-white"
              aria-label="Sair"
              title="Sair"
              onClick={async () => {
                await api('POST', '/api/auth/logout', {});
                setCsrf('');
                router.replace('/login');
              }}
            >
              <IconLogout />
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-surface/90 px-4 py-3 backdrop-blur lg:hidden">
            <button className="grid size-10 place-items-center rounded-lg text-xl hover:bg-default" aria-label="Abrir menu" onClick={() => setOpen(true)}>
              <IconMenu />
            </button>
            <strong className="text-[15px] font-semibold">{current?.label ?? 'Rainha das Sete'}</strong>
          </header>
          <main className="mx-auto w-full max-w-[1180px] flex-1 px-5 pb-16 pt-8 lg:px-10 lg:pt-10" aria-live="polite">
            {children}
          </main>
        </div>
      </div>
    </SessionContext.Provider>
  );
}
