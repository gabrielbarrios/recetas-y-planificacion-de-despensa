import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui';
import { PageHeader } from './page-header';

export interface SectionScreenProps {
  heading: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}

/** A section with nothing to list yet: its header and its empty state. */
export function SectionScreen({ heading, icon, title, children, action }: SectionScreenProps) {
  return (
    <>
      <PageHeader title={heading} />
      <EmptyState icon={icon} title={title} action={action}>
        {children}
      </EmptyState>
    </>
  );
}
