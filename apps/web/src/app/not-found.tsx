import { SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import { ButtonLink, EmptyState } from '@/components/ui';

export const metadata: Metadata = { title: 'Página no encontrada' };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col justify-center px-4">
      <h1 className="sr-only">Página no encontrada</h1>
      <EmptyState
        icon={<SearchX aria-hidden="true" />}
        title="Esta página no existe"
        action={<ButtonLink href="/">Ir a Home</ButtonLink>}
      >
        Puede que el enlace esté incompleto o que la página haya cambiado de lugar.
      </EmptyState>
    </main>
  );
}
