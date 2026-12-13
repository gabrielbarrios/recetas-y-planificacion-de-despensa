import type { ReactNode } from 'react';
import { AuthArea } from '@/components/features/auth/auth-area';

/** Screens for visitors without a session. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthArea>{children}</AuthArea>;
}
