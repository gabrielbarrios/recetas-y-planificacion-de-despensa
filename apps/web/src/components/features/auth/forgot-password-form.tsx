'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ForgotPasswordInput } from '@despensa/types';
import { forgotPasswordSchema } from '@despensa/validation';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Button, TextField } from '@/components/ui';
import { getServices } from '@/data';
import { AUTH_LINK, AuthScreen } from './auth-screen';
import { FormErrorSummary } from './form-error-summary';
import { useAuthForm } from './use-auth-form';

const FIELDS = ['email'] as const;

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const confirmationRef = useRef<HTMLDivElement | null>(null);

  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    mode: 'onBlur',
    shouldFocusError: false,
    defaultValues: { email: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const feedback = useAuthForm(form, { action: 'forgot', idPrefix: 'recuperar', fields: FIELDS });

  const submit = form.handleSubmit(async (values) => {
    feedback.clearFormError();
    try {
      await getServices().auth.forgotPassword({ email: values.email.trim() });
      setSentTo(values.email.trim());
    } catch (error) {
      feedback.reportFailure(error);
    }
  }, feedback.onInvalid);

  useEffect(() => {
    if (sentTo) confirmationRef.current?.focus();
  }, [sentTo]);

  const footer = (
    <p>
      <Link href="/login/" className={AUTH_LINK}>
        Volver a iniciar sesión
      </Link>
    </p>
  );

  if (sentTo) {
    return (
      <AuthScreen title="Revisa tu correo" footer={footer}>
        {/* Same answer whether or not the address has an account (USER_FLOWS §2). */}
        <Alert ref={confirmationRef} tabIndex={-1} variant="success" announce="none">
          Si el correo «{sentTo}» tiene una cuenta, te enviamos un enlace para crear una contraseña
          nueva.
        </Alert>
        <Button
          variant="secondary"
          fullWidth
          className="mt-5"
          onPress={() => {
            form.reset({ email: '' });
            setSentTo(null);
          }}
        >
          Usar otro correo
        </Button>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Recupera tu contraseña"
      intro="Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva."
      footer={footer}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FormErrorSummary ref={feedback.summaryRef} items={feedback.summary} />
        {feedback.formError ? <Alert variant="error">{feedback.formError}</Alert> : null}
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
        <Button type="submit" size="lg" fullWidth isLoading={isSubmitting} loadingLabel="Enviando…">
          Enviar enlace
        </Button>
      </form>
    </AuthScreen>
  );
}
