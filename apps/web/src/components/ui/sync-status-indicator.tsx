'use client';

import type { SyncIndicatorState } from '@despensa/shared';
import {
  CloudCheck,
  CloudOff,
  CloudUpload,
  GitCompareArrows,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  Dialog,
  DialogTrigger,
  Heading,
  Popover,
} from 'react-aria-components';
import { Button } from './button';
import { cx } from './cx';

/** "1 cambio" / "3 cambios": plurals are always spelled out (DESIGN_SYSTEM §8.1). */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** "hoy, 10:42" / "ayer, 18:05" / "6 dic, 09:10". */
export function formatSyncTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'todavía no';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'todavía no';
  const time = new Intl.DateTimeFormat('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return `hoy, ${time}`;
  if (days === 1) return `ayer, ${time}`;
  const day = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' })
    .format(date)
    .replace('.', '');
  return `${day}, ${time}`;
}

interface Presentation {
  icon: ReactNode;
  label: string;
  pill: string;
  detail: string;
}

function present(state: SyncIndicatorState): Presentation {
  switch (state.kind) {
    case 'synced':
      return {
        icon: <CloudCheck aria-hidden="true" size={16} />,
        label: 'Al día',
        pill: 'bg-transparent text-fg-muted group-data-hovered:bg-surface-sunken',
        detail: 'Todo está guardado y sincronizado.',
      };
    case 'syncing':
      return {
        icon: <RefreshCw aria-hidden="true" size={16} className="animate-spin" />,
        label: 'Sincronizando…',
        pill: 'bg-surface-sunken text-neutral-700 group-data-hovered:bg-neutral-200',
        detail: 'Enviando tus cambios…',
      };
    case 'pending':
      return {
        icon: <CloudUpload aria-hidden="true" size={16} />,
        label: plural(state.count, 'pendiente', 'pendientes'),
        pill: 'bg-warning-soft text-warning-fg group-data-hovered:bg-warning-100',
        detail:
          state.count === 1
            ? '1 cambio guardado en este dispositivo. Se enviará en cuanto haya conexión.'
            : `${state.count} cambios guardados en este dispositivo. Se enviarán en cuanto haya conexión.`,
      };
    case 'offline':
      return {
        icon: <CloudOff aria-hidden="true" size={16} />,
        label: 'Sin conexión',
        pill: 'border border-control bg-surface-sunken text-neutral-700 group-data-hovered:bg-neutral-200',
        detail:
          'Puedes seguir usando tus recetas y planes. Tus cambios se guardan aquí y se enviarán después.',
      };
    case 'error':
      return {
        icon: <TriangleAlert aria-hidden="true" size={16} />,
        label: 'Error al sincronizar',
        pill: 'bg-danger-soft text-danger-fg group-data-hovered:bg-danger-100',
        detail: 'No pudimos enviar tus cambios. Siguen guardados en este dispositivo.',
      };
    case 'conflict':
      return {
        icon: <GitCompareArrows aria-hidden="true" size={16} />,
        label: plural(state.count, 'conflicto', 'conflictos'),
        pill: 'border border-info bg-info-soft text-info-fg group-data-hovered:bg-info-100',
        detail:
          state.count === 1
            ? '1 elemento cambió en otro dispositivo. Elige qué versión conservar.'
            : `${state.count} elementos cambiaron en otro dispositivo. Elige qué versión conservar.`,
      };
  }
}

export interface SyncStatusIndicatorProps {
  state: SyncIndicatorState;
  lastSyncedAt: string | null;
  /** "Sincronizar ahora". */
  onSyncNow: () => void;
  /** "Reintentar" after an error. */
  onRetry: () => void;
  /**
   * Extra content at the end of the popover (the link to the conflicts or to
   * the account screen). As a function it receives what closes the popover.
   */
  footer?: ReactNode | ((close: () => void) => ReactNode);
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.21: pill with icon AND text that opens the detail of the
 * sync state. The visible pill is 32 px tall inside a 44 px target.
 */
export function SyncStatusIndicator({
  state,
  lastSyncedAt,
  onSyncNow,
  onRetry,
  footer,
  className,
}: SyncStatusIndicatorProps) {
  const { icon, label, pill, detail } = present(state);
  const offlinePending = state.kind === 'offline' && state.pending > 0 ? state.pending : 0;

  return (
    <DialogTrigger>
      <AriaButton
        aria-label={`Sincronización: ${label}`}
        className={cx(
          'group inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full',
          className,
        )}
      >
        <span
          className={cx(
            'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap',
            'transition-[background-color,scale] duration-(--duration-fast) group-data-pressed:scale-[0.97]',
            pill,
          )}
        >
          {icon}
          {label}
        </span>
      </AriaButton>
      <Popover
        placement="bottom end"
        offset={4}
        className={cx(
          'z-(--z-popover) w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface-raised p-4 shadow-md',
          'transition-[opacity,translate] duration-(--duration-base) data-entering:-translate-y-2',
          'data-entering:opacity-0 data-exiting:opacity-0',
        )}
      >
        <Dialog className="flex flex-col gap-2 text-sm text-fg outline-none">
          {({ close }) => (
            <>
              <Heading slot="title" className="font-sans text-sm font-semibold text-fg">
                {label}
              </Heading>
              <p>{detail}</p>
              {offlinePending > 0 ? (
                <p>{plural(offlinePending, 'cambio pendiente', 'cambios pendientes')}</p>
              ) : null}
              <p className="text-fg-muted">Última sincronización: {formatSyncTime(lastSyncedAt)}</p>
              {state.kind === 'error' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-1 self-start"
                  onPress={() => {
                    onRetry();
                    close();
                  }}
                >
                  Reintentar
                </Button>
              ) : state.kind === 'pending' || state.kind === 'synced' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-1 self-start"
                  onPress={() => {
                    onSyncNow();
                    close();
                  }}
                >
                  Sincronizar ahora
                </Button>
              ) : null}
              {typeof footer === 'function' ? footer(close) : footer}
            </>
          )}
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
