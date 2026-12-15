'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { LoginInput } from '@despensa/types';
import { loginSchema } from '@despensa/validation';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Button, TextField } from '@/components/ui';
import { useSessionManager, useSessionState } from '@/data';
import { AccountSwitchDialog, type AccountConflict } from './account-switch-dialog';
import { SHARED_INTRO, useReturnTarget } from '../shell/session-gate';
import { AUTH_LINK, AuthScreen } from './auth-screen';
import { FormErrorSummary } from './form-error-summary';
import { useAuthForm } from './use-auth-form';

const FIELDS = ['identifier', 'password'] as const;

export function LoginForm() {
  const session = useSessionManager();
  const state = useSessionState();
  const returnTarget = useReturnTarget();
  const [conflict, setConflict] = useState<AccountConflict | null>(null);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    mode: 'onBlur',
    shouldFocusError: false,
    defaultValues: { identifier: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const feedback = useAuthForm(form, { action: 'login', idPrefix: 'login', fields: FIELDS });

  const submit = form.handleSubmit(async (values) => {
    feedback.clearFormError();
    try {
      const result = await session.signIn(values);
      if (result.kind === 'account-conflict') setConflict(result);
    } catch (error) {
      feedback.reportFailure(error);
    }
  }, feedback.onInvalid);

  const expiredUser = state.status === 'guest' && state.notice === 'expired' ? state.user : null;

  return (
    <AuthScreen
      title="Inicia sesión"
      intro={
        returnTarget.toSharedList
          ? SHARED_INTRO
          : 'Entra para ver tus recetas, planes y listas de compras.'
      }
      footer={
        <p>
          ¿No tienes cuenta?{' '}
          <Link href={`/registro/${returnTarget.query}`} className={AUTH_LINK}>
            Crear cuenta
          </Link>
        </p>
      }
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        {expiredUser ? (
          <Alert variant="info" title="Tu sesión terminó" announce="none">
            Inicia sesión de nuevo como «{expiredUser.username}». Tus cambios siguen guardados en
            este dispositivo.
          </Alert>
        ) : null}
        <FormErrorSummary ref={feedback.summaryRef} items={feedback.summary} />
        {feedback.formError ? <Alert variant="error">{feedback.formError}</Alert> : null}

        <TextField
          id={feedback.fieldId('identifier')}
          label="Usuario o correo"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          errorMessage={errors.identifier?.message}
          {...form.register('identifier')}
        />
        <TextField
          id={feedback.fieldId('password')}
          label="Contraseña"
          type="password"
          autoComplete="current-password"
          errorMessage={errors.password?.message}
          {...form.register('password')}
        />

        <Button type="submit" size="lg" fullWidth isLoading={isSubmitting} loadingLabel="Entrando…">
          Iniciar sesión
        </Button>
        <p className="text-center">
          <Link href="/recuperar/" className={AUTH_LINK}>
            Olvidé mi contraseña
          </Link>
        </p>
      </form>
      <AccountSwitchDialog conflict={conflict} onClose={() => setConflict(null)} />
    </AuthScreen>
  );
}
