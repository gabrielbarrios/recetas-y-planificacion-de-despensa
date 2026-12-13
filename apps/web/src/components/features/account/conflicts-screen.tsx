'use client';

import type { ConflictChoice } from '@despensa/shared';
import { CircleCheck, GitCompareArrows } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  ConfirmDialog,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  SkeletonText,
  showToast,
} from '@/components/ui';
import {
  ConflictNotFoundError,
  useConflicts,
  useMealTypes,
  useWorkspace,
  type SyncConflict,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import {
  choiceConfirmation,
  choiceDone,
  choiceLabel,
  conflictName,
  conflictSummary,
  conflictTitle,
  describeVersion,
  differingKeys,
  isDestructiveChoice,
  type MealTypeNames,
  type VersionField,
} from './conflict-text';

const BACK = { href: '/cuenta/', label: 'Cuenta' };
const CARD = 'rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5';

interface VersionProps {
  id: string;
  title: string;
  /** Shown instead of the fields when this side is a deletion. */
  deleted?: string;
  fields: VersionField[];
  differing: ReadonlySet<string>;
}

/** One of the two versions: a titled list of label and value pairs. */
function Version({ id, title, deleted, fields, differing }: VersionProps) {
  return (
    <section
      aria-labelledby={id}
      className="min-w-0 rounded-md border border-line bg-surface-sunken p-3"
    >
      <h3 id={id} className="font-sans text-base font-semibold text-fg">
        {title}
      </h3>
      {deleted ? <p className="mt-2 text-sm font-medium text-fg">{deleted}</p> : null}
      {fields.length > 0 ? (
        <dl className="mt-2 flex flex-col gap-2 text-sm">
          {fields.map((field) => (
            <div key={field.key} className="min-w-0">
              <dt className="flex flex-wrap items-center gap-2 text-fg-muted">
                {field.label}
                {/* Text, not color, says which lines are not the same in both versions. */}
                {differing.has(field.key) ? <Badge tone="info">Distinto</Badge> : null}
              </dt>
              <dd className="mt-0.5 break-words text-fg">
                {Array.isArray(field.value) ? (
                  field.value.length > 0 ? (
                    <ul className="list-disc pl-5">
                      {field.value.map((item, index) => (
                        <li key={`${index}-${item}`}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    'Ninguno'
                  )
                ) : (
                  field.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

interface ConflictCardProps {
  conflict: SyncConflict;
  mealTypes: MealTypeNames;
  isBusy: boolean;
  onChoose: (conflict: SyncConflict, choice: ConflictChoice) => void;
}

function ConflictCard({ conflict, mealTypes, isBusy, onChoose }: ConflictCardProps) {
  const { entity, kind, opId } = conflict;
  const name = conflictName(conflict.local, conflict.remote);
  const mine = useMemo(
    () => describeVersion(entity, conflict.local, mealTypes),
    [entity, conflict.local, mealTypes],
  );
  const theirs = useMemo(
    () => describeVersion(entity, conflict.remote, mealTypes),
    [entity, conflict.remote, mealTypes],
  );
  const differing = useMemo(
    () => (kind === 'edited-here-deleted-there' ? new Set<string>() : differingKeys(mine, theirs)),
    [kind, mine, theirs],
  );
  const changed = mine.filter((field) => differing.has(field.key)).map((field) => field.label);
  const titleId = `conflicto-${opId}`;

  return (
    <section aria-labelledby={titleId} className={`flex flex-col gap-4 ${CARD}`}>
      <div>
        <h2 id={titleId} className="text-xl break-words text-fg">
          {conflictTitle(entity, name)}
        </h2>
        <p className="mt-1 text-base text-fg">{conflictSummary(entity, kind)}</p>
        {kind !== 'edited-here-deleted-there' && changed.length > 0 ? (
          <p className="mt-1 text-sm text-fg-muted">
            Lo que no coincide: {changed.join(', ').toLocaleLowerCase('es-MX')}.
          </p>
        ) : null}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Version
          id={`${titleId}-mia`}
          title="Tu versión, en este dispositivo"
          deleted={
            kind === 'deleted-here-edited-there'
              ? 'La eliminaste en este dispositivo. Así estaba:'
              : undefined
          }
          fields={mine}
          differing={differing}
        />
        <Version
          id={`${titleId}-otra`}
          title="Versión del otro dispositivo"
          deleted={
            kind === 'edited-here-deleted-there'
              ? 'Se eliminó en el otro dispositivo.'
              : conflict.remote === null
                ? 'Todavía no se ha descargado. Podrás verla después de sincronizar.'
                : undefined
          }
          fields={kind === 'edited-here-deleted-there' ? [] : theirs}
          differing={differing}
        />
      </div>

      {conflict.choices.includes('keep-both') ? (
        <p className="text-sm text-fg-muted">
          «Conservar ambas» deja la del otro dispositivo como está y guarda la tuya como una receta
          nueva.
        </p>
      ) : null}
      {kind === 'edited-here-deleted-there' ? (
        <p className="text-sm text-fg-muted">
          «Restaurar con mis cambios» vuelve a crearla en tu cuenta con lo que tienes aquí.
        </p>
      ) : null}

      <div
        role="group"
        aria-labelledby={titleId}
        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap"
      >
        {conflict.choices.map((choice, index) => (
          <Button
            key={choice}
            variant={
              isDestructiveChoice(kind, choice)
                ? 'destructive-outline'
                : index === 0
                  ? 'primary'
                  : 'secondary'
            }
            isDisabled={isBusy}
            onPress={() => onChoose(conflict, choice)}
            className="w-full sm:w-auto"
          >
            {choiceLabel(kind, choice)}
          </Button>
        ))}
      </div>
    </section>
  );
}

/**
 * /cuenta/conflictos/ (OFFLINE_STRATEGY §7, TASKS 6.3): every change of this
 * device that collided with another device, with both versions side by side
 * and the choices for its kind. Nothing is overwritten until the user decides;
 * choices that throw work away ask first.
 */
export function ConflictsScreen() {
  const { conflicts: resolver } = useWorkspace();
  const conflicts = useConflicts();
  const mealTypes = useMealTypes();
  const names = useMemo(
    () => new Map(mealTypes?.map((item) => [item.key, item.name])),
    [mealTypes],
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [settled, setSettled] = useState(false);
  const [confirming, setConfirming] = useState<{
    conflict: SyncConflict;
    choice: ConflictChoice;
  } | null>(null);

  const apply = async (conflict: SyncConflict, choice: ConflictChoice) => {
    setFailed(false);
    setBusy(true);
    try {
      await resolver.resolve(conflict.opId, choice);
      showToast({ variant: 'success', message: choiceDone(conflict.kind, choice) });
    } catch (error) {
      if (error instanceof ConflictNotFoundError) {
        // Settled meanwhile (another tab, a newer edit): the list already shows it.
        showToast({ variant: 'info', message: 'Este conflicto ya estaba resuelto' });
      } else {
        setFailed(true);
        throw error;
      }
    } finally {
      setBusy(false);
      setSettled(true);
    }
  };

  // The card that held the focus is gone: once any confirmation has closed,
  // keyboard and screen reader users are left on the page title.
  useEffect(() => {
    if (!settled || confirming !== null) return;
    const timer = setTimeout(() => {
      document.querySelector<HTMLElement>('h1')?.focus();
      setSettled(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [settled, confirming]);

  const choose = (conflict: SyncConflict, choice: ConflictChoice) => {
    if (isDestructiveChoice(conflict.kind, choice)) {
      setConfirming({ conflict, choice });
      return;
    }
    void apply(conflict, choice).catch(() => undefined);
  };

  const confirmation = confirming
    ? choiceConfirmation(
        confirming.conflict.entity,
        confirming.conflict.kind,
        conflictName(confirming.conflict.local, confirming.conflict.remote),
      )
    : null;

  return (
    <>
      <PageHeader title="Conflictos de sincronización" back={BACK}>
        Cambios hechos aquí que chocaron con otro dispositivo. No se sobrescribe nada hasta que tú
        decidas.
      </PageHeader>

      <div className="mt-6 flex max-w-240 flex-col gap-6">
        {failed ? (
          <Alert variant="error">
            No pudimos aplicar tu decisión. Las dos versiones siguen guardadas; inténtalo de nuevo.
          </Alert>
        ) : null}

        {conflicts === undefined || mealTypes === undefined ? (
          <SkeletonGroup label="Cargando conflictos…" className={CARD}>
            <Skeleton className="h-6 w-1/2" />
            <SkeletonText className="mt-4" />
          </SkeletonGroup>
        ) : conflicts.length === 0 ? (
          <EmptyState
            icon={<CircleCheck aria-hidden="true" />}
            title="No hay conflictos por resolver"
            action={<ButtonLink href="/cuenta/">Volver a Cuenta</ButtonLink>}
          >
            Cuando un cambio hecho aquí choque con otro dispositivo, aparecerá en esta pantalla.
          </EmptyState>
        ) : (
          <>
            <p className="flex items-center gap-2 text-sm text-fg-muted">
              <GitCompareArrows aria-hidden="true" size={16} />
              {conflicts.length === 1
                ? '1 conflicto por resolver'
                : `${conflicts.length} conflictos por resolver`}
            </p>
            {conflicts.map((conflict) => (
              <ConflictCard
                key={conflict.opId}
                conflict={conflict}
                mealTypes={names}
                isBusy={busy}
                onChoose={choose}
              />
            ))}
          </>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        icon={<GitCompareArrows size={24} />}
        title={confirmation?.title ?? ''}
        confirmLabel={confirmation?.confirmLabel ?? ''}
        confirmingLabel={confirmation?.confirmingLabel}
        onConfirm={async () => {
          if (confirming) await apply(confirming.conflict, confirming.choice);
        }}
      >
        {confirmation?.body}
      </ConfirmDialog>
    </>
  );
}
