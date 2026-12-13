'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './button';
import { cx } from './cx';
import { TextArea } from './text-area';
import { showToast } from './toast';
import { useAnnouncer } from './use-announcer';

export interface StepItem {
  /** Stable while the form is open; never sent anywhere. */
  id: string;
  text: string;
}

export interface StepListProps {
  steps: readonly StepItem[];
  onChange: (steps: StepItem[]) => void;
  /** Creates the id of a new step. */
  createId: () => string;
  /** Error of each step, by position. */
  errors?: ReadonlyArray<string | undefined>;
  /** Error of the list as a whole ("Agrega al menos un paso."). */
  errorMessage?: string;
  /** The last step cannot be deleted when the list must not be empty. */
  minSteps?: number;
  maxSteps?: number;
  maxLength?: number;
  isDisabled?: boolean;
  /** Prefix of the textarea ids (`<prefix>-<index>`), for an error summary. */
  idPrefix: string;
  /** Called when focus leaves a step's text. */
  onStepBlur?: (index: number) => void;
}

type Control = 'up' | 'down' | 'text' | 'add';

const ICON_BUTTON =
  'inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-muted ' +
  'transition-colors duration-(--duration-fast) hover:bg-surface-sunken hover:text-fg active:bg-neutral-200 ' +
  'aria-disabled:cursor-not-allowed aria-disabled:text-control-disabled aria-disabled:hover:bg-transparent';

interface StepButtonProps {
  label: string;
  icon: ReactNode;
  control?: Control;
  /** Stays focusable and in the tab order; pressing does nothing. */
  isUnavailable?: boolean;
  tone?: 'neutral' | 'destructive';
  title?: string;
  onPress: () => void;
}

function StepButton({
  label,
  icon,
  control,
  isUnavailable,
  tone,
  title,
  onPress,
}: StepButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={isUnavailable || undefined}
      title={title}
      data-control={control}
      onClick={() => {
        if (!isUnavailable) onPress();
      }}
      className={cx(
        ICON_BUTTON,
        tone === 'destructive' && !isUnavailable && 'hover:bg-danger-soft hover:text-danger-fg',
      )}
    >
      {icon}
    </button>
  );
}

/**
 * DESIGN_SYSTEM §5.13: ordered list of preparation steps. Reordering is done
 * with the up and down buttons (dragging is not required, WCAG 2.5.7); focus
 * stays on the button that was used and the move is announced.
 */
export function StepList({
  steps,
  onChange,
  createId,
  errors = [],
  errorMessage,
  minSteps = 1,
  maxSteps = 100,
  maxLength,
  isDisabled = false,
  idPrefix,
  onStepBlur,
}: StepListProps) {
  const { announce, region } = useAnnouncer();
  const container = useRef<HTMLDivElement | null>(null);
  /** Where focus goes once the list has been drawn again. */
  const [focusRequest, setFocusRequest] = useState<{ id: string | null; control: Control } | null>(
    null,
  );
  const [moved, setMoved] = useState<string | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    const root = container.current;
    const scope = focusRequest.id
      ? root?.querySelector<HTMLElement>(`[data-step="${focusRequest.id}"]`)
      : root;
    scope?.querySelector<HTMLElement>(`[data-control="${focusRequest.control}"]`)?.focus();
    setFocusRequest(null);
  }, [focusRequest]);

  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(null), 600);
    return () => clearTimeout(timer);
  }, [moved]);

  const add = () => {
    const step = { id: createId(), text: '' };
    onChange([...steps, step]);
    setFocusRequest({ id: step.id, control: 'text' });
    announce(`Paso ${steps.length + 1} agregado`);
  };

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    const step = steps[index];
    if (!step || target < 0 || target >= steps.length) return;
    const next = steps.slice();
    next.splice(index, 1);
    next.splice(target, 0, step);
    onChange(next);
    setMoved(step.id);
    setFocusRequest({ id: step.id, control: direction === -1 ? 'up' : 'down' });
    announce(`Paso ${index + 1} movido a la posición ${target + 1} de ${steps.length}`);
  };

  const remove = (index: number) => {
    const step = steps[index];
    if (!step) return;
    const next = steps.filter((item) => item.id !== step.id);
    onChange(next);
    const neighbor = next[index] ?? next[index - 1];
    setFocusRequest(neighbor ? { id: neighbor.id, control: 'text' } : { id: null, control: 'add' });
    announce(`Paso ${index + 1} eliminado`);
    showToast({
      variant: 'info',
      message: 'Paso eliminado',
      action: {
        label: 'Deshacer',
        onAction: () => {
          const restored = next.slice();
          restored.splice(Math.min(index, restored.length), 0, step);
          onChange(restored);
          setFocusRequest({ id: step.id, control: 'text' });
        },
      },
    });
  };

  const canDelete = steps.length > minSteps;
  const canAdd = steps.length < maxSteps;

  return (
    <div ref={container} className="flex flex-col gap-3">
      {steps.length === 0 ? <p className="text-base text-fg-muted">Aún no hay pasos.</p> : null}
      <ol className="flex flex-col gap-3">
        {steps.map((step, index) => {
          const number = index + 1;
          return (
            <li
              key={step.id}
              data-step={step.id}
              className={cx(
                'rounded-lg border border-line bg-surface p-3 transition-colors duration-(--duration-slow)',
                'hover:border-neutral-300 focus-within:border-control-hover',
                moved === step.id && 'bg-primary-soft',
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent tabular-nums"
                >
                  {number}
                </span>
                <span className="min-w-0 flex-1 text-sm font-medium text-fg">Paso {number}</span>
                {isDisabled ? null : (
                  <div className="flex gap-1">
                    <StepButton
                      label={`Subir paso ${number}`}
                      icon={<ArrowUp aria-hidden="true" size={20} />}
                      control="up"
                      isUnavailable={index === 0}
                      onPress={() => move(index, -1)}
                    />
                    <StepButton
                      label={`Bajar paso ${number}`}
                      icon={<ArrowDown aria-hidden="true" size={20} />}
                      control="down"
                      isUnavailable={index === steps.length - 1}
                      onPress={() => move(index, 1)}
                    />
                    <StepButton
                      label={`Eliminar paso ${number}`}
                      icon={<Trash2 aria-hidden="true" size={20} />}
                      tone="destructive"
                      isUnavailable={!canDelete}
                      title={canDelete ? undefined : 'Una receta necesita al menos un paso'}
                      onPress={() => remove(index)}
                    />
                  </div>
                )}
              </div>
              <div className="mt-2">
                <TextArea
                  id={`${idPrefix}-${index}`}
                  label={`Descripción del paso ${number}`}
                  hideLabel
                  minHeight={88}
                  maxLength={maxLength}
                  disabled={isDisabled}
                  value={step.text}
                  errorMessage={errors[index]}
                  onChange={(event) =>
                    onChange(
                      steps.map((item) =>
                        item.id === step.id ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                  onBlur={() => onStepBlur?.(index)}
                  ref={(node) => {
                    if (node) node.dataset.control = 'text';
                  }}
                />
              </div>
            </li>
          );
        })}
      </ol>
      {errorMessage ? (
        <p id={`${idPrefix}-error`} className="text-sm text-danger-fg">
          {errorMessage}
        </p>
      ) : null}
      {canAdd ? (
        <div>
          <Button
            variant="secondary"
            fullWidth
            icon={<Plus aria-hidden="true" size={20} />}
            isDisabled={isDisabled}
            onPress={add}
            // React Aria forwards data attributes to the button element.
            {...{ 'data-control': 'add' }}
          >
            {steps.length === 0 ? 'Agregar primer paso' : 'Agregar paso'}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-fg-muted">Una receta admite máximo {maxSteps} pasos.</p>
      )}
      {region}
    </div>
  );
}
