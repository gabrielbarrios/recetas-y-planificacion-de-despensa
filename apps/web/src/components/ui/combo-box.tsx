'use client';

import {
  cleanText,
  findEntryByName,
  indexEntries,
  normalizeName,
  searchEntries,
} from '@despensa/shared';
import { ChevronDown, Plus } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { cx } from './cx';
import { FieldMessage, INPUT_BASE } from './field-message';
import { Spinner } from './spinner';
import { plural } from './sync-status-indicator';

export interface ComboBoxOption {
  uid: string;
  name: string;
  /** Other names that find it (synonyms, plural, abbreviation). */
  aliases?: readonly string[];
  /** Entries the user created are marked "Tuyo". */
  scope?: 'global' | 'custom';
}

/** What the field holds: the text and, when it names an existing option, that option. */
export interface ComboBoxValue {
  text: string;
  uid: string | null;
}

export const EMPTY_COMBO_VALUE: ComboBoxValue = { text: '', uid: null };

export interface ComboBoxProps {
  label: string;
  options: readonly ComboBoxOption[];
  value: ComboBoxValue;
  onChange: (value: ComboBoxValue) => void;
  onBlur?: () => void;
  description?: ReactNode;
  /** Help shown while the text is a new value: "Se guardará en tu catálogo". */
  newValueHint?: string;
  errorMessage?: string;
  isOptional?: boolean;
  isDisabled?: boolean;
  /** The options are still being read; free text is accepted meanwhile. */
  isLoading?: boolean;
  maxLength?: number;
  placeholder?: string;
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}

const SUGGESTIONS_WHEN_EMPTY = 8;
const RESULTS_LIMIT = 20;
const NEW_VALUE_KEY = '__new__';

type Row = { kind: 'option'; option: ComboBoxOption } | { kind: 'new'; text: string };

/** The typed text inside `name` in semibold (weight, not color: DESIGN_SYSTEM §5.5). */
function Highlighted({ name, typed }: { name: string; typed: string }) {
  const wanted = normalizeName(typed);
  if (wanted === '') return <>{name}</>;
  // Accents and case are ignored to find it; lengths match because
  // normalizing keeps one character per character for the Spanish alphabet.
  const index = normalizeName(name).indexOf(wanted);
  if (index < 0 || normalizeName(name).length !== name.trim().length) return <>{name}</>;
  const start = name.length - name.trimStart().length + index;
  return (
    <>
      {name.slice(0, start)}
      <span className="font-semibold">{name.slice(start, start + wanted.length)}</span>
      {name.slice(start + wanted.length)}
    </>
  );
}

/**
 * DESIGN_SYSTEM §5.5: text field that searches a local catalog while typing
 * and also accepts a value that is not in it. Follows the WAI-ARIA combobox
 * pattern (list autocomplete, `aria-activedescendant`); no option is
 * highlighted until the user moves to one, so Enter keeps what was typed.
 *
 * The value is derived from the text: a name that already exists (also as a
 * synonym, plural or abbreviation, ignoring case and accents) selects that
 * option, anything else is a new value.
 */
export function ComboBox({
  label,
  options,
  value,
  onChange,
  onBlur,
  description,
  newValueHint,
  errorMessage,
  isOptional = false,
  isDisabled = false,
  isLoading = false,
  maxLength,
  placeholder,
  id,
  inputRef,
  className,
}: ComboBoxProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const listId = `${fieldId}-list`;
  const messageId = `${fieldId}-message`;
  const [isOpen, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const index = useMemo(
    () =>
      indexEntries(options.map((option) => ({ ...option, aliases: [...(option.aliases ?? [])] }))),
    [options],
  );

  const typed = cleanText(value.text);
  const rows = useMemo<Row[]>(() => {
    const found =
      typed === ''
        ? index.slice(0, SUGGESTIONS_WHEN_EMPTY).map((item) => item.entry)
        : searchEntries(index, typed, RESULTS_LIMIT);
    const result: Row[] = found.map((option) => ({ kind: 'option', option }));
    if (typed !== '' && !findEntryByName(index, typed)) result.push({ kind: 'new', text: typed });
    return result;
  }, [index, typed]);
  const optionCount = rows.filter((row) => row.kind === 'option').length;

  const rowKey = (row: Row) => (row.kind === 'option' ? row.option.uid : NEW_VALUE_KEY);
  const rowId = (key: string) => `${fieldId}-option-${key}`;

  // The highlighted row may leave the list as the text changes.
  const activeRow = isOpen ? rows.find((row) => rowKey(row) === active) : undefined;

  useEffect(() => {
    if (!activeRow) return;
    const node = list.current?.querySelector<HTMLElement>(`[data-key="${rowKey(activeRow)}"]`);
    if (typeof node?.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [activeRow]);

  const resolve = (text: string): ComboBoxValue => {
    const match = findEntryByName(index, text);
    return { text, uid: match?.uid ?? null };
  };

  const pick = (row: Row) => {
    onChange(
      row.kind === 'option'
        ? { text: row.option.name, uid: row.option.uid }
        : { text: row.text, uid: null },
    );
    setOpen(false);
    setActive(null);
  };

  const move = (step: 1 | -1) => {
    if (rows.length === 0) return;
    const current = activeRow ? rows.indexOf(activeRow) : -1;
    const next =
      current < 0
        ? step === 1
          ? 0
          : rows.length - 1
        : (current + step + rows.length) % rows.length;
    const row = rows[next];
    if (row) setActive(rowKey(row));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) setOpen(true);
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      if (!isOpen) return; // closed: Enter is the form's
      event.preventDefault();
      if (activeRow) pick(activeRow);
      else {
        // Nothing highlighted: the text is accepted as it is.
        onChange(resolve(typed));
        setOpen(false);
      }
    } else if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        setOpen(false);
        setActive(null);
      } else if (value.text !== '') {
        event.preventDefault();
        onChange(EMPTY_COMBO_VALUE);
      }
    }
  };

  const isNew = typed !== '' && value.uid === null && !findEntryByName(index, typed);
  const help = isNew && !isOpen && newValueHint ? newValueHint : description;
  const status = !isOpen
    ? ''
    : optionCount === 0
      ? typed === ''
        ? 'No hay opciones disponibles'
        : `Sin coincidencias. Puedes agregar «${typed}».`
      : `${plural(optionCount, 'opción disponible', 'opciones disponibles')}`;

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={fieldId} className="text-sm font-medium text-fg">
        {label}
        {isOptional ? <span className="font-normal text-fg-muted"> (opcional)</span> : null}
      </label>

      <div className="relative">
        <input
          id={fieldId}
          ref={(node) => {
            input.current = node;
            if (typeof inputRef === 'function') inputRef(node);
            else if (inputRef) inputRef.current = node;
          }}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listId}
          aria-activedescendant={activeRow ? rowId(rowKey(activeRow)) : undefined}
          aria-invalid={errorMessage ? true : undefined}
          aria-required={!isOptional}
          aria-describedby={errorMessage || help ? messageId : undefined}
          autoComplete="off"
          autoCapitalize="sentences"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          disabled={isDisabled}
          maxLength={maxLength}
          placeholder={placeholder}
          value={value.text}
          onChange={(event) => {
            onChange(resolve(event.target.value));
            setOpen(true);
            setActive(null);
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setOpen(false);
            setActive(null);
            // Stray spaces go; the text itself is kept, also when it is new.
            if (typed !== value.text) onChange(resolve(typed));
            onBlur?.();
          }}
          className={cx(
            INPUT_BASE,
            'h-12 pr-12 pl-4 aria-invalid:pr-[47px] aria-invalid:pl-[15px]',
          )}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Mostrar opciones de ${label}`}
          aria-expanded={isOpen}
          aria-controls={listId}
          disabled={isDisabled}
          // Keeps the focus (and the phone keyboard) on the input.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            setOpen((open) => !open);
          }}
          className={cx(
            'absolute top-0.5 right-0.5 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-fg-muted',
            'hover:bg-surface-sunken hover:text-fg disabled:cursor-not-allowed disabled:text-control-disabled',
          )}
        >
          <ChevronDown
            aria-hidden="true"
            size={20}
            className={cx(
              'transition-transform duration-(--duration-fast)',
              isOpen && 'rotate-180',
            )}
          />
        </button>

        <ul
          id={listId}
          ref={list}
          role="listbox"
          aria-label={label}
          hidden={!isOpen}
          // A press on the list must not take the focus away from the input.
          onMouseDown={(event) => event.preventDefault()}
          className={cx(
            'absolute top-full right-0 left-0 z-(--z-popover) mt-1 max-h-[min(320px,50dvh)] overflow-y-auto',
            'rounded-lg border border-line bg-surface-raised p-1 shadow-md',
          )}
        >
          {isLoading ? (
            <li
              role="presentation"
              className="flex min-h-11 items-center gap-2 px-3 text-sm text-fg-muted"
            >
              <Spinner size={16} /> Cargando catálogo…
            </li>
          ) : null}
          {!isLoading && optionCount === 0 ? (
            <li
              role="presentation"
              className="flex min-h-11 items-center px-3 text-sm text-fg-muted"
            >
              {typed === '' ? 'No hay opciones disponibles' : 'Sin coincidencias en el catálogo'}
            </li>
          ) : null}
          {rows.map((row) => {
            const key = rowKey(row);
            const isActive = activeRow !== undefined && rowKey(activeRow) === key;
            return (
              <li
                key={key}
                id={rowId(key)}
                data-key={key}
                role="option"
                aria-selected={row.kind === 'option' && row.option.uid === value.uid}
                onClick={() => pick(row)}
                onMouseMove={() => setActive(key)}
                className={cx(
                  'flex min-h-11 cursor-pointer items-center gap-2 rounded-[8px] px-3 text-base text-fg',
                  isActive && 'bg-surface-sunken outline-2 -outline-offset-2 outline-focus',
                  row.kind === 'new' &&
                    'mt-1 rounded-t-none border-t border-line font-semibold text-primary-hover',
                  row.kind === 'option' &&
                    row.option.uid === value.uid &&
                    'bg-primary-soft font-semibold text-primary-active',
                )}
              >
                {row.kind === 'new' ? (
                  <>
                    <Plus aria-hidden="true" size={20} className="shrink-0" />
                    <span className="min-w-0 break-words">Agregar «{row.text}»</span>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 break-words">
                      <Highlighted name={row.option.name} typed={typed} />
                    </span>
                    {row.option.scope === 'custom' ? (
                      <span className="shrink-0 text-xs font-normal text-fg-muted">Tuyo</span>
                    ) : null}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <span role="status" aria-live="polite" className="sr-only">
        {status}
      </span>
      <FieldMessage id={messageId} errorMessage={errorMessage} description={help} />
    </div>
  );
}
