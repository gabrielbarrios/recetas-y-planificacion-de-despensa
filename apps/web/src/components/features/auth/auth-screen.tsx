'use client';

import type { ReactNode } from 'react';
import { Alert } from '@/components/ui';
import { useNetwork } from '@/data';

export interface AuthScreenProps {
  title: string;
  /** One line under the title. */
  intro?: ReactNode;
  children: ReactNode;
  /** Links to the other auth screens. */
  footer?: ReactNode;
}

/** Frame shared by the four auth screens. They all need a connection and say so (USER_FLOWS §2). */
export function AuthScreen({ title, intro, children, footer }: AuthScreenProps) {
  const { connected } = useNetwork();

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-120 flex-col justify-center px-4 py-10">
      <p className="font-display text-[1.375rem] leading-none font-semibold text-primary-active">
        Despensa
      </p>
      <main className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-xs md:p-6">
        <h1 tabIndex={-1} className="text-2xl text-fg md:text-3xl">
          {title}
        </h1>
        {intro ? <p className="mt-2 text-base text-fg-muted">{intro}</p> : null}
        {connected ? null : (
          <Alert variant="warning" title="Sin conexión" className="mt-5">
            Esta pantalla necesita internet. Cuando la recuperes podrás continuar.
          </Alert>
        )}
        <div className="mt-6">{children}</div>
      </main>
      {footer ? (
        <div className="mt-6 flex flex-col items-center gap-3 text-base text-fg">{footer}</div>
      ) : null}
    </div>
  );
}

/** Inline text link used between auth screens. */
export const AUTH_LINK =
  'inline-flex min-h-6 items-center rounded-sm font-medium text-link underline decoration-1 underline-offset-[3px] hover:decoration-2';
