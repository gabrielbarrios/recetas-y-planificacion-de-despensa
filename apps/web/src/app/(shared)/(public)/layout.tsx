import type { ReactNode } from 'react';
import { SharedShell } from '@/components/features/shared-list/shared-shell';
import { OptionalSession } from '@/components/features/shell/session-gate';

/**
 * Pages opened from a shared recipe link: anyone can see them, with or
 * without an account, and without the app navigation.
 */
export default function SharedPublicLayout({ children }: { children: ReactNode }) {
  return (
    <OptionalSession>
      <SharedShell>{children}</SharedShell>
    </OptionalSession>
  );
}
