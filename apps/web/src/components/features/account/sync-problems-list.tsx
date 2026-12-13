'use client';

import { useState } from 'react';
import { Button, ButtonLink, ConfirmDialog, showToast } from '@/components/ui';
import { useSyncProblems, useWorkspace, type SyncProblem } from '@/data';

const ENTITY_NAMES: Partial<Record<SyncProblem['entity'], string>> = {
  recipe: 'Receta',
  store: 'Tienda',
  ingredient: 'Ingrediente',
  unit: 'Unidad',
  'pantry-plan': 'Plan',
};

/** "Receta «Guacamole»: no se pudo guardar". */
export function describeProblem(problem: SyncProblem): string {
  const subject = ENTITY_NAMES[problem.entity] ?? 'Elemento';
  const named = problem.recordName ? `${subject} «${problem.recordName}»` : subject;
  if (problem.status === 'conflict') return `${named}: cambió en otro dispositivo`;
  const what =
    problem.action === 'delete'
      ? 'no se pudo eliminar'
      : problem.action === 'image'
        ? 'no se pudo subir la foto'
        : 'no se pudo guardar';
  return `${named}: ${what}`;
}

/**
 * The changes that are stuck, one by one (OFFLINE_STRATEGY §5 and §7): what
 * it was, why the server refused it, and the ways out. A refused change can
 * be sent again as it is, fixed, or given up; a conflict goes to the screen
 * that shows both versions. None of them holds back the rest of the queue.
 */
export function SyncProblemsList() {
  const { sync } = useWorkspace();
  const problems = useSyncProblems();
  const [discarding, setDiscarding] = useState<SyncProblem | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (problem: SyncProblem) => {
    setRetrying(problem.opId);
    try {
      const result = await sync.retry(problem.opId);
      if (result.outcome !== 'completed') {
        showToast({
          variant: 'warning',
          message: 'No se pudo enviar ahora. Se intentará de nuevo cuando haya conexión.',
        });
      }
    } finally {
      setRetrying(null);
    }
  };

  if (!problems || problems.length === 0) return null;

  return (
    <>
      <ul aria-label="Cambios que no se pudieron enviar" className="flex flex-col gap-3">
        {problems.map((problem) => (
          <li
            key={problem.opId}
            className="flex flex-col gap-2 rounded-md border border-line bg-surface-sunken p-3"
          >
            <p id={`problema-${problem.opId}`} className="font-medium break-words text-fg">
              {describeProblem(problem)}
            </p>
            {problem.message ? (
              <p className="text-sm break-words text-fg-muted">{problem.message}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {problem.status === 'conflict' ? (
                <ButtonLink href="/cuenta/conflictos/" variant="secondary" size="sm">
                  Resolver conflicto
                </ButtonLink>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-describedby={`problema-${problem.opId}`}
                  isLoading={retrying === problem.opId}
                  loadingLabel="Enviando…"
                  onPress={() => void retry(problem)}
                >
                  Reintentar
                </Button>
              )}
              {problem.status === 'failed' &&
              problem.entity === 'recipe' &&
              problem.action !== 'delete' ? (
                <ButtonLink
                  href={`/recetas/editar/?id=${problem.uid}`}
                  variant="secondary"
                  size="sm"
                >
                  Corregir receta
                </ButtonLink>
              ) : null}
              {problem.status === 'failed' &&
              problem.entity === 'pantry-plan' &&
              problem.action !== 'delete' ? (
                <ButtonLink
                  href={`/despensa/plan/?id=${problem.uid}`}
                  variant="secondary"
                  size="sm"
                >
                  Revisar plan
                </ButtonLink>
              ) : null}
              {problem.status === 'failed' ? (
                <Button
                  variant="destructive-outline"
                  size="sm"
                  aria-describedby={`problema-${problem.opId}`}
                  onPress={() => setDiscarding(problem)}
                >
                  Descartar cambio
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        isOpen={discarding !== null}
        onOpenChange={(open) => {
          if (!open) setDiscarding(null);
        }}
        title="¿Descartar este cambio?"
        confirmLabel="Descartar cambio"
        confirmingLabel="Descartando…"
        onConfirm={async () => {
          if (!discarding) return;
          await sync.discard(discarding.opId);
          showToast({ variant: 'success', message: 'Cambio descartado' });
        }}
      >
        {discarding ? `${describeProblem(discarding)}. ` : ''}
        Dejará de intentarse y este dispositivo volverá a la versión guardada en tu cuenta. Si nunca
        llegó a tu cuenta, se borrará de este dispositivo.
      </ConfirmDialog>
    </>
  );
}
