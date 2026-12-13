'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ResetPasswordInput } from '@despensa/types';
import { resetPasswordSchema } from '@despensa/validation';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Button, ButtonLink, TextField } from '@/components/ui';
import { useSessionManager } from '@/data';
import { AccountSwitchDialog, type AccountConflict } from './account-switch-dialog';
import { AUTH_LINK, AuthScreen } from './auth-screen';
import { FormErrorSummary } from './form-error-summary';
import { useAuthForm } from './use-auth-form';

const FIELDS = ['password', 'passwordConfirmation'] as const;

/** `/restablecer/?code=…`, reached from the link in the recovery email. */
export function ResetPasswordForm() {
  const code = useSearchParams().get('code') ?? '';
  const session = useSessionManager();
  const [conflict, setConflict] = useState<AccountConflict | null>(null);

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    mode: 'onBlur',
    shouldFocusError: false,
    defaultValues: { code, password: '', passwordConfirmation: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const feedback = useAuthForm(form, { action: 'reset', idPrefix: 'restablecer', fields: FIELDS });

  const submit = form.handleSubmit(async (values) => {
    feedback.clearFormError();
    try {
      // The API answers with a session: the new password signs the user in.
      const result = await session.resetPassword(values);
      if (result.kind === 'account-conflict') setConflict(result);
    } catch (error) {
      feedback.reportFailure(error);
    }
  }, feedback.onInvalid);

  const footer = (
    <p>
      <Link href="/login/" className={AUTH_LINK}>
        Volver a iniciar sesión
      </Link>
    </p>
  );

  if (code === '') {
    return (
      <AuthScreen title="Crea una contraseña nueva" footer={footer}>
        <Alert variant="error" announce="none" title="El enlace no es válido o ya venció">
          Pide un enlace nuevo y ábrelo desde el correo que te enviemos.
        </Alert>
        <ButtonLink href="/recuperar/" fullWidth className="mt-5">
          Pedir un enlace nuevo
        </ButtonLink>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Crea una contraseña nueva"
      intro="Elige una contraseña de al menos 8 caracteres."
      footer={footer}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FormErrorSummary ref={feedback.summaryRef} items={feedback.summary} />
        {feedback.formError ? (
          <Alert
            variant="error"
            actions={
              <Link href="/recuperar/" className={AUTH_LINK}>
                Pedir un enlace nuevo
              </Link>
            }
          >
            {feedback.formError}
          </Alert>
        ) : null}
        <TextField
          id={feedback.fieldId('password')}
          label="Contraseña nueva"
          type="password"
          autoComplete="new-password"
          errorMessage={errors.password?.message}
          {...form.register('password', {
            onChange: () => {
              if (form.getFieldState('passwordConfirmation').isTouched) {
                void form.trigger('passwordConfirmation');
              }
            },
          })}
        />
        <TextField
          id={feedback.fieldId('passwordConfirmation')}
          label="Confirmar contraseña"
          type="password"
          autoComplete="new-password"
          errorMessage={errors.passwordConfirmation?.message}
          {...form.register('passwordConfirmation')}
        />
        <Button
          type="submit"
          size="lg"
          fullWidth
          isLoading={isSubmitting}
          loadingLabel="Guardando…"
        >
          Guardar contraseña
        </Button>
      </form>
      <AccountSwitchDialog conflict={conflict} onClose={() => setConflict(null)} />
    </AuthScreen>
  );
}
