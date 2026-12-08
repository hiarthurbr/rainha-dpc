'use client';

import { useCallback, useEffect, useState } from 'react';

let csrfToken = '';
export const setCsrf = (value: string) => {
  csrfToken = value;
};
export const getCsrf = () => csrfToken;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: string[]
  ) {
    super(message);
  }
}

/** Chamada à API do painel. Em 401 (fora do login) leva o usuário à tela de entrada. */
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['x-csrf-token'] = csrfToken;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin'
  });
  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (response.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/setup')) {
    csrfToken = '';
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') window.location.assign('/login');
    throw new ApiError(401, data.error || 'Sessão expirada');
  }
  if (!response.ok) {
    const details = Array.isArray(data.details) ? data.details.map(String) : undefined;
    throw new ApiError(response.status, data.error || `Erro ${response.status}`, details);
  }
  return data as T;
}

/** Mensagens da API (em inglês) que o usuário do painel costuma ver, em português. */
const TRANSLATIONS: Array<[RegExp, string]> = [
  [/^invalid username or password$/i, 'Usuário ou senha inválidos.'],
  [/^too many failed (sign-in )?attempts/i, 'Muitas tentativas erradas. Tente de novo em 15 minutos.'],
  [/^invalid setup token$/i, 'Token de configuração inválido.'],
  [/^an administrator already exists$/i, 'Já existe um administrador. Entre com a conta dele.'],
  [/^sign in required$|^session expired/i, 'Sessão expirada. Entre de novo.'],
  [/^device not found$/i, 'Dispositivo não encontrado.'],
  [/^profile not found$/i, 'Perfil não encontrado.']
];

function translate(message: string): string {
  for (const [pattern, text] of TRANSLATIONS) if (pattern.test(message)) return text;
  return message;
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const message = translate(error.message);
    return error.details?.length ? `${message}: ${error.details.join('; ')}` : message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Carrega um recurso da API e permite recarregá-lo. `path = null` não carrega nada. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>('GET', path));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setLoading(Boolean(path));
    void reload();
  }, [path, reload]);

  return { data, error, loading, reload };
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
}

export const lines = (value: string) =>
  value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
