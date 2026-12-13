import { Spinner } from '@/components/ui';

/** Full-screen wait while the session is being decided. Never a blank page. */
export function LoadingScreen({ label = 'Abriendo Despensa…' }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <p aria-hidden="true" className="font-display text-3xl font-semibold text-primary-active">
        Despensa
      </p>
      <p role="status" className="flex items-center gap-2 text-base text-fg-muted">
        <Spinner />
        {label}
      </p>
    </div>
  );
}
