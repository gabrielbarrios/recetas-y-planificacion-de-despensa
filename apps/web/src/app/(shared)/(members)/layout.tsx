import type { ReactNode } from 'react';
import { SharedShell } from '@/components/features/shared-list/shared-shell';
import { RequireSession } from '@/components/features/shell/session-gate';

/** Pages opened from a shared list link: an account is required, without the app navigation. */
export default function SharedMembersLayout({ children }: { children: ReactNode }) {
  return (
    <RequireSession>
      <SharedShell>{children}</SharedShell>
    </RequireSession>
  );
}
