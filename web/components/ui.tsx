'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { errorText, formatDate } from '@/lib/client';

// ---- avisos ------------------------------------------------------------------------------------

type Notify = (message: string, bad?: boolean) => void;
const ToastContext = createContext<Notify>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; bad: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback<Notify>((message, bad = false) => {
    setToast({ message, bad });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 5000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <ToastContext.Provider value={notify}>
      {children}
      {toast ? (
        <div className={toast.bad ? 'toast bad' : 'toast'} role="status">
          {toast.message}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

// ---- botão assíncrono: bloqueia durante a ação e mostra o erro em aviso ------------------------------

type ActionProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onAction: () => Promise<unknown> | unknown;
};

export function ActionButton({ onAction, disabled, children, ...rest }: ActionProps) {
  const notify = useToast();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onAction();
        } catch (error) {
          notify(errorText(error), true);
        } finally {
          if (mounted.current) setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

// ---- peças de tela ------------------------------------------------------------------------------------

export function Badge({ kind = '', children }: { kind?: 'ok' | 'warn' | 'bad' | 'info' | ''; children: ReactNode }) {
  return <span className={`badge ${kind}`.trim()}>{children}</span>;
}

export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">Rainha das Sete</div>
        <h1>{title}</h1>
        {children ? <p className="muted">{children}</p> : null}
      </div>
      {actions ? <div className="actions" style={{ marginTop: 0 }}>{actions}</div> : null}
    </div>
  );
}

export function Panel({ title, wide, children }: { title?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={wide ? 'panel wide' : 'panel'}>
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  );
}

export function Loading({ error }: { error?: string | null }) {
  return error ? <div className="notice" role="alert">{error}</div> : <p className="muted">Carregando…</p>;
}

export function BackLink({ href, children = '← Voltar' }: { href: string; children?: ReactNode }) {
  return <Link href={href}>{children}</Link>;
}

type DeviceLike = { retired: boolean; online: boolean; inSync: boolean; localChanges: boolean };

export function DeviceBadges({ device }: { device: DeviceLike }) {
  if (device.retired) return <Badge kind="bad">aposentado</Badge>;
  return (
    <>
      {device.online ? <Badge kind="ok">online</Badge> : <Badge kind="warn">offline</Badge>}
      {device.inSync ? <Badge kind="ok">política em dia</Badge> : <Badge kind="warn">política pendente</Badge>}
      {device.localChanges ? <Badge kind="warn">alteração local</Badge> : null}
    </>
  );
}

export const When = ({ value }: { value: string | null | undefined }) => <>{formatDate(value)}</>;
