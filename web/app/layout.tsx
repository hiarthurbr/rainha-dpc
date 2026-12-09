import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Toast } from '@heroui/react';
import './globals.css';

const inter = localFont({
  src: [
    // O mesmo Inter variável do site institucional, servido do próprio domínio (sem chamadas ao Google).
    { path: './fonts/inter-latin-ext.woff2', weight: '100 900', style: 'normal' },
    { path: './fonts/inter-latin.woff2', weight: '100 900', style: 'normal' }
  ],
  variable: '--font-inter',
  display: 'swap'
});

export const metadata: Metadata = {
  title: { default: 'Rainha das Sete · Gestão de dispositivos', template: '%s · Rainha das Sete' },
  description: 'Painel de gestão dos dispositivos Android da Rainha das Sete (DPC).',
  robots: { index: false, follow: false },
  icons: { icon: '/brand/favicon.svg', apple: '/brand/apple-icon.png' }
};

export const viewport: Viewport = { themeColor: '#0d181d' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} light`} data-theme="light">
      <body className="bg-background text-foreground">
        {children}
        <Toast.Provider placement="bottom" />
      </body>
    </html>
  );
}
