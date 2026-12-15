'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema } from '@despensa/validation';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert, Button, TextField } from '@/components/ui';
import { useSessionManager } from '@/data';
import { AccountSwitchDialog, type AccountConflict } from './account-switch-dialog';
import { SHARED_INTRO, useReturnTarget } from '../shell/session-gate';
import { AUTH_LINK, AuthScreen } from './auth-screen';
import { FormErrorSummary } from './form-error-summary';
import { useAuthForm } from './use-auth-form';

// The API contract has no confirmation field: it only exists in this form.
const registerFormSchema = registerSchema
  .extend({
    passwordConfirmation: z
      .string({ error: 'Confirma tu contraseña.' })
      .min(1, 'Confirma tu contraseña.'),
  })
  .refine((value) => value.password === value.passwordConfirmation, {
    path: ['passwordConfirmation'],
    message: 'Las contraseñas no coinciden.',
  });

type RegisterFormValues = z.input<typeof registerFormSchema>;

const FIELDS = ['username', 'email', 'password', 'passwordConfirmation'] as const;

export function RegisterForm() {
  const returnTarget = useReturnTarget();
  const session = useSessionManager();
  const [conflict, setConflict] = useState<AccountConflict | null>(null);

  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    mode: 'onBlur',
    shouldFocusError: false,
    defaultValues: { username: '', email: '', password: '', passwordConfirmation: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const feedback = useAuthForm(form, { action: 'register', idPrefix: 'registro', fields: FIELDS });

  const submit = form.handleSubmit(async ({ username, email, password }) => {
    feedback.clearFormError();
    try {
      const result = await session.register({
        username: username.trim(),
        email: email.trim(),
        password,
      });
      if (result.kind === 'account-conflict') setConflict(result);
    } catch (error) {
      feedback.reportFailure(error);
    }
  }, feedback.onInvalid);

  return (
    <AuthScreen
      title="Crea tu cuenta"
      intro={
        returnTarget.toSharedList ? SHARED_INTRO : 'Guarda tus recetas y arma tus planes de comida.'
      }
      footer={
        <p>
          ¿Ya tienes cuenta?{' '}
          <Link href={`/login/${returnTarget.query}`} className={AUTH_LINK}>
            Iniciar sesión
          </Link>
        </p>
      }
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FormErrorSummary ref={feedback.summaryRef} items={feedback.summary} />
        {feedback.formError ? <Alert variant="error">{feedback.formError}</Alert> : null}

        <TextField
          id={feedback.fieldId('username')}
          label="Nombre de usuario"
          description="De 3 a 30 caracteres: letras, números, punto y guion bajo."
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={30}
          errorMessage={errors.username?.message}
          {...form.register('username')}
        />
        <TextField
          id={feedback.fieldId('email')}
          label="Correo"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          errorMessage={errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          id={feedback.fieldId('password')}
          label="Contraseña"
          type="password"
          description="Al menos 8 caracteres."
          autoComplete="new-password"
          errorMessage={errors.password?.message}
          {...form.register('password', {
            // Re-check the confirmation when the password changes after it.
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
          loadingLabel="Creando cuenta…"
        >
          Crear cuenta
        </Button>
      </form>
      <AccountSwitchDialog conflict={conflict} onClose={() => setConflict(null)} />
    </AuthScreen>
  );
}
