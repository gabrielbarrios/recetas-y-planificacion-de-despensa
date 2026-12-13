'use client';

import { normalizeName } from '@despensa/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  ConfirmDialog,
  Dialog,
  IconButton,
  Skeleton,
  SkeletonGroup,
  TextField,
  showToast,
} from '@/components/ui';
import {
  DuplicateStoreNameError,
  useRecipes,
  useStores,
  useWorkspace,
  type LocalStoreRecord,
} from '@/data';

const SECTION = 'rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5';
const STORE_NAME_MAX = 60;

/** Message for a store name the repository refused; the validation message when it has one. */
function describeStoreError(error: unknown): string {
  if (error instanceof DuplicateStoreNameError) return 'Ya tienes una tienda con ese nombre.';
  const issues = (error as { issues?: Array<{ message?: unknown }> } | null)?.issues;
  const message = issues?.[0]?.message;
  return typeof message === 'string'
    ? message
    : 'No pudimos guardar la tienda en este dispositivo. Inténtalo de nuevo.';
}

/** Mis tiendas (USER_FLOWS §8, TASKS 2.20): add, rename and delete the places to buy. */
export function StoresSection() {
  const { stores: repository } = useWorkspace();
  const stores = useStores();
  const recipes = useRecipes();

  const [name, setName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [isAdding, setAdding] = useState(false);
  const addInput = useRef<HTMLInputElement | null>(null);

  const [renaming, setRenaming] = useState<LocalStoreRecord | null>(null);
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);

  const [deleting, setDeleting] = useState<LocalStoreRecord | null>(null);

  const sorted = useMemo(
    () =>
      stores
        ?.map((store) => ({ store, key: normalizeName(store.name) }))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((entry) => entry.store),
    [stores],
  );

  const usage = (uid: string) =>
    recipes?.filter((recipe) => recipe.ingredients.some((item) => item.storeUid === uid)).length ??
    0;

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setAdding(true);
    setAddError(null);
    try {
      const created = await repository.add({ name });
      setName('');
      showToast({ variant: 'success', message: `Tienda «${created.name}» agregada` });
    } catch (error) {
      setAddError(describeStoreError(error));
    } finally {
      setAdding(false);
      addInput.current?.focus();
    }
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renaming) return;
    setIsRenaming(true);
    setRenameError(null);
    try {
      await repository.rename(renaming.uid, {
        name: newName,
        description: renaming.description,
      });
      setRenaming(null);
      showToast({ variant: 'success', message: 'Tienda actualizada' });
    } catch (error) {
      setRenameError(describeStoreError(error));
    } finally {
      setIsRenaming(false);
    }
  };

  const used = deleting ? usage(deleting.uid) : 0;

  return (
    <section aria-labelledby="cuenta-tiendas">
      <h2 id="cuenta-tiendas" className="text-xl text-fg">
        Mis tiendas
      </h2>
      <div className={`mt-3 flex flex-col gap-4 ${SECTION}`}>
        <p className="text-base text-fg-muted">
          Los lugares donde compras. Se usan en los ingredientes de tus recetas y para agrupar la
          lista de compras.
        </p>

        {sorted === undefined ? (
          <SkeletonGroup label="Cargando tiendas…" className="flex flex-col gap-2">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </SkeletonGroup>
        ) : sorted.length === 0 ? (
          <p className="text-base text-fg">
            Aún no tienes tiendas. Agrega la primera aquí o al escribir un ingrediente.
          </p>
        ) : (
          <ul aria-label="Tiendas" className="divide-y divide-line">
            {sorted.map((store) => (
              <li key={store.uid} className="flex items-center gap-1 py-1">
                <span className="min-w-0 flex-1 font-medium break-words text-fg">{store.name}</span>
                <IconButton
                  label={`Cambiar el nombre de ${store.name}`}
                  icon={<Pencil aria-hidden="true" size={20} />}
                  onPress={() => {
                    setRenaming(store);
                    setNewName(store.name);
                    setRenameError(null);
                  }}
                />
                <IconButton
                  label={`Eliminar ${store.name}`}
                  icon={<Trash2 aria-hidden="true" size={20} />}
                  tone="destructive"
                  onPress={() => setDeleting(store)}
                />
              </li>
            ))}
          </ul>
        )}

        <form
          noValidate
          onSubmit={(event) => void add(event)}
          className="flex flex-col gap-3 sm:flex-row sm:items-start"
        >
          <TextField
            ref={addInput}
            label="Nueva tienda"
            maxLength={STORE_NAME_MAX}
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setAddError(null);
            }}
            errorMessage={addError ?? undefined}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            icon={<Plus aria-hidden="true" size={20} />}
            isLoading={isAdding}
            loadingLabel="Agregando…"
            // Lines up with the input, below its label.
            className="min-h-12 sm:mt-[1.6875rem]"
          >
            Agregar tienda
          </Button>
        </form>
      </div>

      <Dialog
        isOpen={renaming !== null}
        onOpenChange={(open) => {
          if (!open && !isRenaming) setRenaming(null);
        }}
        title="Cambiar nombre de la tienda"
        isDismissable={false}
      >
        <form
          noValidate
          onSubmit={(event) => void rename(event)}
          className="flex flex-col gap-6 p-0.5"
        >
          <TextField
            label="Nombre"
            maxLength={STORE_NAME_MAX}
            autoComplete="off"
            value={newName}
            onChange={(event) => {
              setNewName(event.target.value);
              setRenameError(null);
            }}
            errorMessage={renameError ?? undefined}
            description="Las recetas que la usan mostrarán el nombre nuevo."
          />
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button
              type="submit"
              isLoading={isRenaming}
              loadingLabel="Guardando…"
              className="w-full sm:w-auto"
            >
              Guardar nombre
            </Button>
            <Button
              variant="secondary"
              isDisabled={isRenaming}
              onPress={() => setRenaming(null)}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`¿Eliminar la tienda «${deleting?.name ?? ''}»?`}
        confirmLabel="Eliminar tienda"
        confirmingLabel="Eliminando…"
        onConfirm={async () => {
          if (!deleting) return;
          await repository.remove(deleting.uid);
          showToast({ variant: 'success', message: 'Tienda eliminada' });
        }}
      >
        {used > 0
          ? `${used === 1 ? '1 receta la usa' : `${used} recetas la usan`}. `
          : 'Ninguna receta la usa. '}
        Las recetas no se modifican; sus ingredientes quedarán sin lugar de compra asignado en
        listas nuevas.
      </ConfirmDialog>
    </section>
  );
}
