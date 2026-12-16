'use client';

import {
  COST_LABELS,
  DIFFICULTY_LABELS,
  RECIPE_COSTS,
  RECIPE_DIFFICULTIES,
  RECIPE_IMAGE_MIME_TYPES,
  RECIPE_LIMITS,
  YOUTUBE_URL_MAX_LENGTH,
  type RecipeCost,
  type RecipeDifficulty,
  type RecipeVisibility,
} from '@despensa/shared';
import { Lock, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  Alert,
  Button,
  ButtonLink,
  ChipGroup,
  ConfirmDialog,
  DurationField,
  FormErrorSummary,
  ImageUploader,
  NumberField,
  SegmentedControl,
  StepList,
  TextField,
  showToast,
  type ComboBoxOption,
  type SegmentOption,
} from '@/components/ui';
import {
  useIngredientOptions,
  useMealTypes,
  useNetwork,
  useStores,
  useSyncProblems,
  useUnitOptions,
  useWorkspace,
  type ImageChange,
  type LocalRecipe,
  type ProcessedImage,
} from '@/data';
import { canTakePhoto, prepareRecipeImage } from '@/platform';
import { IngredientRows } from './ingredient-rows';
import {
  FIELD_IDS,
  checkVideoUrl,
  emptyRecipeForm,
  focusField,
  formToDraft,
  recipeToForm,
  summarize,
  validateRecipeForm,
  type RecipeFormErrors,
  type RecipeFormValues,
} from './recipe-form-model';
import { useUnsavedChangesGuard } from './use-unsaved-changes';

export interface RecipeFormProps {
  /** The recipe being edited; a new one is created without it. */
  recipe?: LocalRecipe;
  /** Where the picture of `recipe` is loaded from, when it has one. */
  imageSource?: string | null;
}

const VISIBILITY_OPTIONS: ReadonlyArray<SegmentOption<RecipeVisibility>> = [
  { value: 'private', label: 'Privada' },
  { value: 'public', label: 'Pública' },
];

const UNSET = 'unset';

const DIFFICULTY_OPTIONS: ReadonlyArray<SegmentOption<RecipeDifficulty | typeof UNSET>> = [
  { value: UNSET, label: 'Sin definir' },
  ...RECIPE_DIFFICULTIES.map((value) => ({ value, label: DIFFICULTY_LABELS[value] })),
];

const COST_OPTIONS: ReadonlyArray<SegmentOption<RecipeCost | typeof UNSET>> = [
  { value: UNSET, label: 'Sin definir' },
  ...RECIPE_COSTS.map((value) => ({
    value,
    label: `${COST_LABELS[value].symbol} ${COST_LABELS[value].name}`,
    accessibleLabel: COST_LABELS[value].name,
  })),
];

const SECTION = 'flex flex-col gap-5 rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5';
const NO_ERRORS: RecipeFormErrors = { rows: [], stepTexts: [] };

const createId = () => crypto.randomUUID();

/**
 * Create and edit a recipe (USER_FLOWS §4, TASKS 2.17). Saving writes the
 * recipe, whatever it introduces and its picture to the device in one step;
 * the network is not involved, so it works the same offline.
 */
export function RecipeForm({ recipe, imageSource = null }: RecipeFormProps) {
  const { recipes } = useWorkspace();
  const network = useNetwork();
  const mealTypes = useMealTypes();
  const ingredients = useIngredientOptions();
  const units = useUnitOptions();
  const stores = useStores();
  const problems = useSyncProblems();

  const storeOptions = useMemo<ComboBoxOption[] | undefined>(
    () => stores?.map((store) => ({ uid: store.uid, name: store.name })),
    [stores],
  );

  // Read once: the form must not start over when the stored recipe changes
  // underneath it (a sync marking it as sent, for example).
  const [defaults] = useState<RecipeFormValues>(() =>
    recipe ? recipeToForm(recipe, createId) : emptyRecipeForm(createId),
  );
  const form = useForm<RecipeFormValues>({ defaultValues: defaults });
  const { control, handleSubmit, formState, watch, getValues, setValue, setFocus } = form;

  // A store deleted since the recipe was saved is not offered again: the line
  // simply has no store (API_SPECIFICATION §5). A renamed one shows its name.
  const alignedStores = useRef(false);
  useEffect(() => {
    if (alignedStores.current || !stores || !recipe) return;
    alignedStores.current = true;
    const live = new Map(stores.map((store) => [store.uid, store.name]));
    const rows = getValues('ingredients');
    const aligned = rows.map((row) => {
      if (row.store.uid === null) return row;
      const name = live.get(row.store.uid);
      if (name === undefined) return { ...row, store: { text: '', uid: null } };
      return name === row.store.text ? row : { ...row, store: { text: name, uid: row.store.uid } };
    });
    if (aligned.some((row, index) => row !== rows[index])) {
      // Not an edit by the user: it must not count as an unsaved change.
      form.reset({ ...getValues(), ingredients: aligned });
    }
  }, [stores, recipe, getValues, form]);

  const [imageChange, setImageChange] = useState<ImageChange>({ kind: 'keep' });
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  useEffect(
    () => () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    },
    [localPreview],
  );

  const [submitted, setSubmitted] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const values = watch();
  // After the first failed submit the errors follow what is typed.
  const errors = useMemo(
    () => (submitted ? (validateRecipeForm(values) ?? NO_ERRORS) : NO_ERRORS),
    [submitted, values],
  );
  const summary = useMemo(() => summarize(errors), [errors]);

  // The video link is checked when the person leaves the field, not only on
  // submit: a pasted link is easy to get wrong and the field is the last one.
  const [videoLeft, setVideoLeft] = useState(false);
  const videoCheck = checkVideoUrl(values.videoUrl);
  const videoError = submitted
    ? errors.videoUrl
    : videoLeft && 'error' in videoCheck
      ? videoCheck.error
      : undefined;
  const leaveVideoField = () => {
    setVideoLeft(true);
    // A recognized link is shown the way it will be saved, so the person sees it was understood.
    const current = getValues('videoUrl');
    const checked = checkVideoUrl(current);
    if ('value' in checked && checked.value !== '' && checked.value !== current) {
      setValue('videoUrl', checked.value, { shouldDirty: true });
    }
  };
  const clearVideo = () => {
    setValue('videoUrl', '', { shouldDirty: true });
    setVideoLeft(false);
    // The button goes away with the link: focus stays on the field.
    setFocus('videoUrl');
  };

  const hasChanges = !isSaving && (formState.isDirty || imageChange.kind !== 'keep');
  const guard = useUnsavedChangesGuard(hasChanges);
  const backHref = recipe ? `/recetas/ver/?id=${recipe.uid}` : '/recetas/';

  const online = network.connected && network.serverReachable;
  const previewUrl =
    imageChange.kind === 'replace'
      ? localPreview
      : imageChange.kind === 'remove'
        ? null
        : imageSource;
  const isPendingUpload =
    !online &&
    previewUrl !== null &&
    (imageChange.kind === 'replace' || previewUrl.startsWith('blob:'));

  const selectImage = (image: ProcessedImage) => {
    setLocalPreview(URL.createObjectURL(image.blob));
    setImageChange({ kind: 'replace', image });
  };

  const removeImage = () => {
    const previous = { change: imageChange, preview: localPreview };
    setImageChange(imageSource ? { kind: 'remove' } : { kind: 'keep' });
    // The object URL stays alive while "Deshacer" can bring the picture back.
    showToast({
      variant: 'info',
      message: 'Foto quitada',
      action: {
        label: 'Deshacer',
        onAction: () => {
          setImageChange(previous.change);
          setLocalPreview(previous.preview);
        },
      },
    });
  };

  // A public recipe that becomes private leaves Buscar, so that change is
  // confirmed before it is saved. Only when the server already knows the
  // recipe: one never sent was never public. Copies others saved stay theirs.
  const [confirmingPrivate, setConfirmingPrivate] = useState<RecipeFormValues | null>(null);
  const hidesFromOthers = (current: RecipeFormValues) =>
    recipe !== undefined &&
    recipe.version > 0 &&
    recipe.visibility === 'public' &&
    current.visibility === 'private';

  const submit = handleSubmit(async (current) => {
    setSaveFailed(false);
    const problemsFound = validateRecipeForm(current);
    if (problemsFound) {
      setSubmitted(true);
      const [first] = summarize(problemsFound);
      // The summary announces itself; focus goes to the first field to fix.
      if (first) requestAnimationFrame(() => focusField(first.fieldId));
      return;
    }
    if (hidesFromOthers(current)) {
      setConfirmingPrivate(current);
      return;
    }
    await save(current);
  });

  const save = async (current: RecipeFormValues) => {
    setSaving(true);
    try {
      const saved = await recipes.save(formToDraft(current), {
        uid: recipe?.uid,
        image: imageChange,
      });
      showToast({
        variant: 'success',
        message: online
          ? 'Receta guardada'
          : 'Receta guardada en este dispositivo. Se enviará al reconectar.',
      });
      guard.leaveNow(`/recetas/ver/?id=${saved.uid}`, { replace: true });
    } catch {
      setSaving(false);
      setSaveFailed(true);
    }
  };

  const rejected = recipe
    ? problems?.find((problem) => problem.entity === 'recipe' && problem.uid === recipe.uid)
    : undefined;
  const losesAudience = recipe?.visibility === 'public' && values.visibility === 'private';

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="mt-6 flex max-w-180 flex-col gap-6"
    >
      {rejected ? (
        <Alert
          variant="warning"
          announce="none"
          title={
            rejected.status === 'conflict'
              ? 'Esta receta cambió en otro dispositivo'
              : 'No pudimos enviar esta receta'
          }
          actions={
            rejected.status === 'conflict' ? (
              <ButtonLink href="/cuenta/conflictos/" variant="secondary" size="sm">
                Revisar conflicto
              </ButtonLink>
            ) : undefined
          }
        >
          {rejected.status === 'conflict'
            ? 'Tu versión sigue guardada en este dispositivo y no se ha sobrescrito nada. Compara las dos versiones y elige cuál conservar antes de seguir editando.'
            : `${rejected.message ? `${rejected.message} ` : ''}Tu versión sigue guardada en este dispositivo. Corrígela y guárdala de nuevo para volver a enviarla.`}
        </Alert>
      ) : null}

      <FormErrorSummary items={summary} announce="auto" />
      {saveFailed ? (
        <Alert variant="error">
          No pudimos guardar la receta en este dispositivo. Lo que escribiste sigue aquí; inténtalo
          de nuevo.
        </Alert>
      ) : null}

      <section aria-labelledby="receta-general" className={SECTION}>
        <h2 id="receta-general" className="text-xl text-fg">
          Información general
        </h2>
        <Controller
          control={control}
          name="name"
          render={({ field }) => (
            <TextField
              id={FIELD_IDS.name}
              label="Nombre"
              maxLength={RECIPE_LIMITS.nameMax}
              autoComplete="off"
              isDisabled={isSaving}
              errorMessage={errors.name}
              name={field.name}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              ref={field.ref}
            />
          )}
        />
        <Controller
          control={control}
          name="visibility"
          render={({ field }) => (
            <div className="flex flex-col gap-2">
              <SegmentedControl
                label="Visibilidad"
                options={VISIBILITY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
                isDisabled={isSaving}
                description={
                  field.value === 'public'
                    ? 'Cualquier persona podrá encontrarla en Buscar y guardar una copia.'
                    : 'Solo tú puedes verla.'
                }
              />
              {losesAudience ? (
                <Alert variant="warning" title="Dejará de ser pública">
                  Ya no aparecerá en Buscar. Quienes guardaron una copia la conservan.
                </Alert>
              ) : null}
            </div>
          )}
        />
        <Controller
          control={control}
          name="servings"
          render={({ field }) => (
            <NumberField
              id={FIELD_IDS.servings}
              label="Raciones"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              minValue={RECIPE_LIMITS.servingsMin}
              maxValue={RECIPE_LIMITS.servingsMax}
              decrementLabel="Quitar una ración"
              incrementLabel="Agregar una ración"
              isDisabled={isSaving}
              errorMessage={errors.servings}
            />
          )}
        />
        <Controller
          control={control}
          name="mealTypes"
          render={({ field }) => (
            <ChipGroup
              id={FIELD_IDS.mealTypes}
              label="Tipos de comida"
              options={(mealTypes ?? []).map((item) => ({ value: item.key, label: item.name }))}
              value={field.value}
              onChange={field.onChange}
              isDisabled={isSaving}
              errorMessage={errors.mealTypes}
              description="Elige todos los momentos en que la prepararías."
            />
          )}
        />
        <Controller
          control={control}
          name="durationMinutes"
          render={({ field }) => (
            <DurationField
              id={FIELD_IDS.durationMinutes}
              isOptional
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              isDisabled={isSaving}
              errorMessage={errors.durationMinutes}
            />
          )}
        />
        <Controller
          control={control}
          name="difficulty"
          render={({ field }) => (
            <SegmentedControl
              label="Dificultad"
              options={DIFFICULTY_OPTIONS}
              value={field.value === '' ? UNSET : field.value}
              onChange={(next) => field.onChange(next === UNSET ? '' : next)}
              isDisabled={isSaving}
            />
          )}
        />
        <Controller
          control={control}
          name="cost"
          render={({ field }) => (
            <SegmentedControl
              label="Costo"
              options={COST_OPTIONS}
              value={field.value === '' ? UNSET : field.value}
              onChange={(next) => field.onChange(next === UNSET ? '' : next)}
              isDisabled={isSaving}
            />
          )}
        />
      </section>

      <section aria-labelledby="receta-foto" className={SECTION}>
        <h2 id="receta-foto" className="text-xl text-fg">
          Foto
        </h2>
        <ImageUploader<ProcessedImage>
          label="Foto de la receta"
          previewUrl={previewUrl}
          alt={values.name.trim() || 'Foto de la receta'}
          prepare={(file, signal) => prepareRecipeImage(file, signal)}
          onSelect={selectImage}
          onRemove={removeImage}
          isPendingUpload={isPendingUpload}
          canTakePhoto={canTakePhoto()}
          acceptedTypes={RECIPE_IMAGE_MIME_TYPES}
          isDisabled={isSaving}
        />
      </section>

      <section aria-labelledby="receta-ingredientes-titulo" className={SECTION}>
        <h2 id="receta-ingredientes-titulo" className="text-xl text-fg">
          Ingredientes
        </h2>
        <div id={FIELD_IDS.ingredients}>
          <Controller
            control={control}
            name="ingredients"
            render={({ field }) => (
              <IngredientRows
                rows={field.value}
                onChange={field.onChange}
                createId={createId}
                ingredientOptions={ingredients}
                unitOptions={units}
                storeOptions={storeOptions}
                errors={errors.rows}
                errorMessage={errors.ingredients}
                isDisabled={isSaving}
              />
            )}
          />
        </div>
      </section>

      <section aria-labelledby="receta-pasos-titulo" className={SECTION}>
        <h2 id="receta-pasos-titulo" className="text-xl text-fg">
          Preparación
        </h2>
        <div id={FIELD_IDS.steps}>
          <Controller
            control={control}
            name="steps"
            render={({ field }) => (
              <StepList
                steps={field.value}
                onChange={field.onChange}
                createId={createId}
                errors={errors.stepTexts}
                errorMessage={errors.steps}
                maxSteps={RECIPE_LIMITS.stepsMax}
                maxLength={RECIPE_LIMITS.stepTextMax}
                idPrefix="receta-paso"
                isDisabled={isSaving}
              />
            )}
          />
        </div>
      </section>

      <section aria-labelledby="receta-video-titulo" className={SECTION}>
        <h2 id="receta-video-titulo" className="text-xl text-fg">
          Video
        </h2>
        <Controller
          control={control}
          name="videoUrl"
          render={({ field }) => (
            <div className="flex flex-col gap-3">
              <TextField
                id={FIELD_IDS.videoUrl}
                label="Enlace de YouTube"
                isOptional
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={YOUTUBE_URL_MAX_LENGTH}
                placeholder="Ej. https://youtu.be/…"
                isDisabled={isSaving}
                errorMessage={videoError}
                description="Pega el enlace de un video de YouTube. Sirven los de youtube.com/watch, youtu.be y youtube.com/shorts. Se abre desde la receta."
                name={field.name}
                value={field.value}
                onChange={field.onChange}
                onBlur={() => {
                  field.onBlur();
                  leaveVideoField();
                }}
                ref={field.ref}
              />
              {field.value.trim() !== '' ? (
                <div>
                  <Button
                    variant="secondary"
                    icon={<X aria-hidden="true" size={20} />}
                    isDisabled={isSaving}
                    onPress={clearVideo}
                  >
                    Quitar video
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        />
      </section>

      <div className="flex flex-col gap-2 sm:flex-row-reverse sm:justify-start">
        <Button
          type="submit"
          isLoading={isSaving}
          loadingLabel="Guardando…"
          className="w-full sm:w-auto"
        >
          Guardar receta
        </Button>
        <Button
          variant="secondary"
          isDisabled={isSaving}
          onPress={() => guard.leave(backHref)}
          className="w-full sm:w-auto"
        >
          Cancelar
        </Button>
      </div>

      {guard.dialog}
      <ConfirmDialog
        isOpen={confirmingPrivate !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmingPrivate(null);
        }}
        title={`¿Hacer privada «${(confirmingPrivate?.name ?? recipe?.name ?? '').trim()}»?`}
        confirmLabel="Hacer privada y guardar"
        confirmingLabel="Guardando…"
        cancelLabel="Seguir editando"
        icon={<Lock size={24} />}
        onConfirm={async () => {
          if (confirmingPrivate) await save(confirmingPrivate);
        }}
      >
        Ya no aparecerá en Buscar. Quienes guardaron una copia la conservan, y tú la conservas con
        todo su contenido.
      </ConfirmDialog>
    </form>
  );
}
