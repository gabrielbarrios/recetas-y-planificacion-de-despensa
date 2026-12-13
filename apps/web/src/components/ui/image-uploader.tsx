'use client';

import { Camera, CloudUpload, ImageUp, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { DropZone, FileTrigger } from 'react-aria-components';
import { Button } from './button';
import { cx } from './cx';

export type ImageUploadProblem = 'unsupported-type' | 'too-large' | 'unreadable';

const PROBLEM_MESSAGES: Record<ImageUploadProblem, string> = {
  'unsupported-type': 'Ese archivo no es una imagen JPG, PNG o WebP.',
  'too-large': 'La foto pesa más de 5 MB. Elige una más ligera.',
  unreadable: 'No pudimos abrir esa foto. Prueba con otra.',
};

export interface ImageUploaderProps<TImage> {
  label?: string;
  /** Address of the picture to show (a local blob or the server's); null when there is none. */
  previewUrl: string | null;
  /** Text alternative of the preview: the name of the recipe. */
  alt: string;
  /**
   * Validates and prepares the chosen file (resize, rotation). Rejects with
   * an error carrying `problem` when the file cannot be used.
   */
  prepare: (file: File, signal: AbortSignal) => Promise<TImage>;
  /** A prepared picture is ready: the caller keeps it and updates `previewUrl`. */
  onSelect: (image: TImage) => void;
  onRemove: () => void;
  /** The picture is only on this device so far. */
  isPendingUpload?: boolean;
  /** Offers "Tomar foto" (devices with a camera). */
  canTakePhoto?: boolean;
  acceptedTypes: readonly string[];
  isDisabled?: boolean;
  className?: string;
}

function problemOf(error: unknown): ImageUploadProblem {
  const problem = (error as { problem?: unknown } | null)?.problem;
  return problem === 'unsupported-type' || problem === 'too-large' ? problem : 'unreadable';
}

/**
 * DESIGN_SYSTEM §5.12: one picture per recipe. Drop it, choose a file or take
 * a photo; it is prepared on the device before anything is stored. The zone
 * itself never takes focus: every action is a button.
 */
export function ImageUploader<TImage>({
  label = 'Foto',
  previewUrl,
  alt,
  prepare,
  onSelect,
  onRemove,
  isPendingUpload = false,
  canTakePhoto = false,
  acceptedTypes,
  isDisabled = false,
  className,
}: ImageUploaderProps<TImage>) {
  const headingId = useId();
  const messageId = useId();
  const [problem, setProblem] = useState<ImageUploadProblem | null>(null);
  const [isPreparing, setPreparing] = useState(false);
  const work = useRef<AbortController | null>(null);

  useEffect(() => () => work.current?.abort(), []);

  const accept = async (file: File | null | undefined) => {
    if (!file || isDisabled) return;
    work.current?.abort();
    const controller = new AbortController();
    work.current = controller;
    setProblem(null);
    // Cheap checks first, so a wrong file is refused before any work.
    if (!acceptedTypes.includes(file.type)) {
      setProblem('unsupported-type');
      return;
    }
    setPreparing(true);
    try {
      const image = await prepare(file, controller.signal);
      if (!controller.signal.aborted) onSelect(image);
    } catch (error) {
      if (!controller.signal.aborted) setProblem(problemOf(error));
    } finally {
      if (work.current === controller) {
        work.current = null;
        setPreparing(false);
      }
    }
  };

  const cancel = () => {
    work.current?.abort();
    work.current = null;
    setPreparing(false);
  };

  const chooseFile = (
    <FileTrigger
      acceptedFileTypes={[...acceptedTypes]}
      onSelect={(files) => void accept(files?.[0])}
    >
      <Button
        variant="secondary"
        icon={<ImageUp aria-hidden="true" size={20} />}
        isDisabled={isDisabled || isPreparing}
      >
        {previewUrl ? 'Reemplazar' : 'Elegir archivo'}
      </Button>
    </FileTrigger>
  );
  const takePhoto = canTakePhoto ? (
    <FileTrigger
      acceptedFileTypes={[...acceptedTypes]}
      defaultCamera="environment"
      onSelect={(files) => void accept(files?.[0])}
    >
      <Button
        variant="secondary"
        icon={<Camera aria-hidden="true" size={20} />}
        isDisabled={isDisabled || isPreparing}
      >
        Tomar foto
      </Button>
    </FileTrigger>
  ) : null;

  return (
    <div
      role="group"
      aria-labelledby={headingId}
      aria-describedby={messageId}
      aria-busy={isPreparing || undefined}
      className={cx('flex max-w-180 flex-col gap-2', className)}
    >
      <p id={headingId} className="text-sm font-medium text-fg">
        {label} <span className="font-normal text-fg-muted">(opcional)</span>
      </p>

      <DropZone
        isDisabled={isDisabled || isPreparing}
        getDropOperation={(types) =>
          acceptedTypes.some((type) => types.has(type)) || types.has('Files') ? 'copy' : 'cancel'
        }
        onDrop={(event) => {
          const item = event.items.find((entry) => entry.kind === 'file');
          if (item?.kind === 'file') void item.getFile().then((file) => accept(file));
        }}
        className={cx(
          'group relative flex aspect-4/3 w-full flex-col items-center justify-center overflow-hidden rounded-lg md:aspect-video',
          previewUrl ? 'bg-neutral-800' : 'border-2 border-dashed bg-surface',
          !previewUrl && (problem ? 'border-danger' : 'border-control'),
          previewUrl && problem && 'outline-2 outline-danger',
          'data-drop-target:border-solid data-drop-target:border-primary data-drop-target:bg-primary-soft',
          'data-disabled:border-control-disabled',
          isDisabled && !previewUrl && 'bg-surface-sunken',
        )}
      >
        {({ isDropTarget }) => (
          <>
            {previewUrl ? (
              <>
                {/* A local blob or an upload of this account: nothing for next/image to optimize. */}
                <img
                  src={previewUrl}
                  alt={alt}
                  className={cx(
                    'absolute inset-0 size-full object-cover',
                    (isPreparing || isDropTarget) && 'opacity-60',
                  )}
                />
                {/* The square the recipe card will show. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 aspect-square -translate-x-1/2 border-x border-white/60"
                />
                {isPendingUpload && !isPreparing ? (
                  <span className="absolute bottom-2 left-2 inline-flex min-h-6 items-center gap-1 rounded-full bg-surface-inverse px-2 text-xs font-semibold text-white">
                    <CloudUpload aria-hidden="true" size={14} />
                    Se subirá al reconectar
                  </span>
                ) : null}
              </>
            ) : null}

            {isPreparing ? (
              <div className="relative flex flex-col items-center gap-3 p-4 text-center">
                <p
                  role="status"
                  className={cx(
                    'rounded-md px-2 text-base font-medium',
                    previewUrl ? 'bg-surface-inverse text-white' : 'text-fg',
                  )}
                >
                  Preparando foto…
                </p>
                <Button variant="secondary" size="sm" onPress={cancel}>
                  Cancelar
                </Button>
                <span
                  aria-hidden="true"
                  className="absolute -bottom-px left-0 h-1 w-full animate-pulse bg-primary"
                />
              </div>
            ) : isDropTarget ? (
              <p className="relative rounded-md bg-primary-soft px-3 py-1 text-base font-semibold text-primary-active">
                Suelta la foto para agregarla
              </p>
            ) : previewUrl ? null : (
              <div className="flex flex-col items-center gap-3 p-4 text-center">
                <ImageUp aria-hidden="true" size={32} className="text-fg-muted" />
                <p className="hidden text-base text-fg md:pointer-fine:block">
                  Arrastra una foto aquí
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {chooseFile}
                  {takePhoto}
                </div>
              </div>
            )}
          </>
        )}
      </DropZone>

      {previewUrl ? (
        <div className="flex flex-wrap gap-2">
          {chooseFile}
          {takePhoto}
          <Button
            variant="destructive-outline"
            icon={<Trash2 aria-hidden="true" size={20} />}
            isDisabled={isDisabled || isPreparing}
            onPress={() => {
              setProblem(null);
              onRemove();
            }}
          >
            Quitar
          </Button>
        </div>
      ) : null}

      <div id={messageId}>
        {problem ? (
          <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-fg">
            <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-danger" />
            <span>{PROBLEM_MESSAGES[problem]}</span>
          </p>
        ) : (
          <p className="text-sm text-fg-muted">JPG, PNG o WebP. Máximo 5 MB.</p>
        )}
      </div>
    </div>
  );
}
