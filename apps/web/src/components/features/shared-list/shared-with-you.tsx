'use client';

import { CloudOff, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';
import { Alert, Button, Skeleton, SkeletonGroup } from '@/components/ui';
import { useSharedListsIndex } from '@/data';
import { sharedListPath } from '../shell/session-gate';
import { planDatesText, progressText } from '../shopping/shopping-text';

export const SHARED_WITH_YOU_TITLE = 'Compartidas contigo';

/**
 * "Compartidas contigo" in Despensa: the shopping lists other people shared
 * with the user (those whose link the user opened). Read from the server, so
 * only with a connection.
 */
export function SharedWithYou() {
  const state = useSharedListsIndex();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-xl text-fg">
        {SHARED_WITH_YOU_TITLE}
      </h2>
      {state.status === 'loading' ? (
        <SkeletonGroup label="Cargando listas compartidas…" className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full rounded-lg" />
        </SkeletonGroup>
      ) : state.status === 'offline' ? (
        <p className="flex items-start gap-2 text-sm text-fg-muted">
          <CloudOff aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
          Sin conexión. Las listas que otras personas te compartieron se ven con internet.
        </p>
      ) : state.status === 'error' ? (
        <Alert
          variant="error"
          actions={
            <Button variant="secondary" size="sm" onPress={state.retry}>
              Reintentar
            </Button>
          }
        >
          No pudimos cargar las listas compartidas contigo.
        </Alert>
      ) : state.lists.length === 0 ? (
        <p className="max-w-[65ch] text-sm text-fg-muted">
          Nadie te ha compartido una lista todavía. Cuando abras un enlace que te compartan,
          aparecerá aquí.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3">
          {state.lists.map((list) => (
            <li
              key={list.token}
              data-shared-list-card
              className="relative flex flex-col gap-1 rounded-lg border border-line bg-surface p-4 shadow-xs"
            >
              <Link
                href={sharedListPath(list.token)}
                className="font-display text-lg font-semibold break-words text-fg underline-offset-[3px] after:absolute after:inset-0 hover:underline"
              >
                {list.planName}
              </Link>
              <p className="text-sm text-fg-muted">{planDatesText(list.startDate, list.endDate)}</p>
              <p className="flex items-center gap-1 text-sm text-fg">
                <UsersRound aria-hidden="true" size={16} className="shrink-0 text-fg-muted" />
                Lista de {list.ownerName}
              </p>
              <p className="text-sm text-fg-muted tabular-nums">
                {progressText(list.checked, list.total)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
