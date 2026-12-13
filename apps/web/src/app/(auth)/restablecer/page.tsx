import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from '@/components/features/auth/reset-password-form';
import { LoadingScreen } from '@/components/features/shell/loading-screen';

export const metadata: Metadata = { title: 'Restablecer contraseña' };

export default function ResetPasswordPage() {
  // The code comes in the query string, which only exists in the browser.
  return (
    <Suspense fallback={<LoadingScreen label="Abriendo el enlace…" />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
