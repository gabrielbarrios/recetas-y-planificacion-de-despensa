'use client';

import type { ReactNode } from 'react';
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from 'react-aria-components';
import { cx } from './cx';

export interface TabItem<T extends string> {
  key: T;
  label: string;
  content: ReactNode;
}

export interface TabsProps<T extends string> {
  /** Accessible name of the tab list: "Secciones del plan". */
  label: string;
  items: readonly TabItem<T>[];
  selectedKey: T;
  onSelectionChange: (key: T) => void;
  className?: string;
}

/**
 * Tabs (WAI-ARIA tabs pattern through React Aria): arrow keys move between
 * tabs, the panel is reachable with Tab. The selection is controlled so the
 * screen can keep it in the URL. Only the selected panel is rendered. Tabs
 * are 44 px tall and the selected one is marked by weight and an underline,
 * not only by color.
 */
export function Tabs<T extends string>({
  label,
  items,
  selectedKey,
  onSelectionChange,
  className,
}: TabsProps<T>) {
  return (
    <AriaTabs
      selectedKey={selectedKey}
      onSelectionChange={(key) => onSelectionChange(String(key) as T)}
      className={cx('flex flex-col', className)}
    >
      <TabList aria-label={label} data-print-hidden="" className="flex gap-1 border-b border-line">
        {items.map((item) => (
          <Tab
            key={item.key}
            id={item.key}
            className={cx(
              '-mb-px flex min-h-11 min-w-24 cursor-pointer items-center justify-center rounded-t-md border-b-[3px] border-transparent px-4',
              'text-base font-medium text-fg-muted outline-none transition-colors duration-(--duration-fast)',
              'data-hovered:bg-surface-sunken data-hovered:text-fg',
              'data-selected:border-primary data-selected:font-semibold data-selected:text-primary-active',
              'data-focus-visible:outline-2 data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus',
            )}
          >
            {item.label}
          </Tab>
        ))}
      </TabList>
      {items.map((item) => (
        <TabPanel
          key={item.key}
          id={item.key}
          className="rounded-sm pt-6 outline-none data-focus-visible:outline-2 data-focus-visible:outline-offset-4 data-focus-visible:outline-focus"
        >
          {item.content}
        </TabPanel>
      ))}
    </AriaTabs>
  );
}
