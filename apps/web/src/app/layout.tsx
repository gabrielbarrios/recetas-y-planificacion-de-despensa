import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppProviders } from '@/components/providers/app-providers';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: { default: 'Despensa', template: '%s · Despensa' },
  description: 'Tus recetas, planes de comida y listas de compras, también sin conexión.',
  applicationName: 'Despensa',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: { capable: true, title: 'Despensa', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

// Zoom is never restricted (WCAG 1.4.4): no maximum-scale, no user-scalable.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#fbf8f3',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-MX">
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
