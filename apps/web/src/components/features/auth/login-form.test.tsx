import type { SessionUser } from '@despensa/types';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as DataModule from '@/data';
import { ApiError, NetworkError, type SessionState, type SignInResult } from '@/data';
import { SHARED_INTRO, SHARED_RECIPE_INTRO } from '../shell/session-gate';
import { LoginForm } from './login-form';
import { RegisterForm } from './register-form';

const mocks = vi.hoisted(() => ({
  signIn: vi.fn<(input: { identifier: string; password: string }) => Promise<SignInResult>>(),
  confirmAccountSwitch: vi.fn<() => Promise<void>>(),
  cancelAccountSwitch: vi.fn<() => Promise<void>>(),
  state: { status: 'guest', notice: null } as SessionState,
  network: { connected: true, serverReachable: true },
}));

vi.mock('@/data', async (importOriginal) => ({
  ...(await importOriginal<typeof DataModule>()),
  useSessionManager: () => ({
    signIn: mocks.signIn,
    confirmAccountSwitch: mocks.confirmAccountSwitch,
    cancelAccountSwitch: mocks.cancelAccountSwitch,
  }),
  useSessionState: () => mocks.state,
  useNetwork: () => mocks.network,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ANA: SessionUser = { id: 1, username: 'ana', email: 'ana@example.mx' };

function describedBy(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

describe('LoginForm', () => {
  beforeEach(() => {
    mocks.signIn.mockReset().mockResolvedValue({ kind: 'signed-in' });
    mocks.confirmAccountSwitch.mockReset().mockResolvedValue(undefined);
    mocks.cancelAccountSwitch.mockReset().mockResolvedValue(undefined);
    mocks.state = { status: 'guest', notice: null };
    mocks.network = { connected: true, serverReachable: true };
  });

  it('renders one h1, labelled fields with autocomplete, and links to the other auth screens', () => {
    render(<LoginForm />);

    expect(screen.getByRole('heading', { level: 1, name: 'Inicia sesión' })).toBeInTheDocument();
    expect(screen.getByLabelText('Usuario o correo')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
      'href',
      '/registro/',
    );
    expect(screen.getByRole('link', { name: 'Olvidé mi contraseña' })).toHaveAttribute(
      'href',
      '/recuperar/',
    );
  });

  describe('validation', () => {
    it('on an empty submit: no request, a focused summary and a message on each field', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);

      await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

      const summary = await screen.findByText('Revisa 2 campos');
      // Focus moves to the summary, which is how the errors get announced.
      await waitFor(() => expect(summary.closest('[tabindex="-1"]')).toHaveFocus());
      expect(mocks.signIn).not.toHaveBeenCalled();

      const identifier = screen.getByLabelText('Usuario o correo');
      const password = screen.getByLabelText('Contraseña');
      expect(identifier).toBeInvalid();
      expect(describedBy(identifier)).toContain('Escribe tu usuario o correo.');
      expect(password).toBeInvalid();
      expect(describedBy(password)).toContain('Escribe tu contraseña.');
    });

    it('the summary links move focus to the field that needs attention', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);
      await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

      const summary = (await screen.findByText('Revisa 2 campos')).closest(
        '[tabindex="-1"]',
      ) as HTMLElement;
      await user.click(within(summary).getByRole('link', { name: 'Escribe tu contraseña.' }));

      expect(screen.getByLabelText('Contraseña')).toHaveFocus();
    });

    it('validates a field when leaving it, not on every keystroke', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);
      const identifier = screen.getByLabelText('Usuario o correo');

      await user.click(identifier);
      expect(identifier).not.toBeInvalid();
      await user.tab(); // leaves the field empty

      await waitFor(() => expect(identifier).toBeInvalid());
      expect(describedBy(identifier)).toContain('Escribe tu usuario o correo.');
      // No summary yet: nothing was submitted.
      expect(screen.queryByText(/Revisa \d campo/)).not.toBeInTheDocument();
    });

    it('clears the error once the field is corrected, keeping what was typed', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);
      const identifier = screen.getByLabelText('Usuario o correo');
      await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
      await screen.findByText('Revisa 2 campos');

      await user.type(identifier, 'ana');

      await waitFor(() => expect(identifier).not.toBeInvalid());
      expect(identifier).toHaveValue('ana');
      expect(screen.getByText('Revisa 1 campo')).toBeInTheDocument();
    });
  });

  describe('keyboard', () => {
    it('signs in using only the keyboard: Tab between fields, Enter to submit', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);

      await user.tab();
      expect(screen.getByLabelText('Usuario o correo')).toHaveFocus();
      await user.keyboard('ana@example.mx');
      await user.tab();
      expect(screen.getByLabelText('Contraseña')).toHaveFocus();
      await user.keyboard('secreto123{Enter}');

      await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(1));
      expect(mocks.signIn).toHaveBeenCalledWith({
        identifier: 'ana@example.mx',
        password: 'secreto123',
      });
    });

    it('follows the visual order: fields, reveal button, submit, then links', async () => {
      const user = userEvent.setup();
      render(<LoginForm />);
      const order: Array<string | null> = [];

      for (let step = 0; step < 6; step += 1) {
        await user.tab();
        const element = document.activeElement as HTMLElement;
        order.push(
          element.getAttribute('aria-label') ?? element.textContent ?? element.getAttribute('id'),
        );
      }

      expect(order).toEqual([
        '', // identifier input (named by its label)
        '', // password input
        'Mostrar contraseña',
        'Iniciar sesión',
        'Olvidé mi contraseña',
        'Crear cuenta',
      ]);
    });
  });

  describe('submitting', () => {
    it('shows progress and blocks a second submit while the request is in flight', async () => {
      const user = userEvent.setup();
      let finish: (result: SignInResult) => void = () => undefined;
      mocks.signIn.mockReturnValue(new Promise<SignInResult>((resolve) => (finish = resolve)));
      render(<LoginForm />);

      await user.type(screen.getByLabelText('Usuario o correo'), 'ana');
      await user.type(screen.getByLabelText('Contraseña'), 'secreto123{Enter}');

      const busy = await screen.findByRole('button', { name: 'Entrando…' });
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      await user.click(busy);
      expect(mocks.signIn).toHaveBeenCalledTimes(1);

      finish({ kind: 'signed-in' });
      expect(await screen.findByRole('button', { name: 'Iniciar sesión' })).toBeInTheDocument();
    });

    it('announces a generic message for bad credentials and keeps the typed values', async () => {
      const user = userEvent.setup();
      mocks.signIn.mockRejectedValue(
        new ApiError({
          status: 401,
          code: 'UNAUTHENTICATED',
          message: 'Usuario o contraseña incorrectos',
        }),
      );
      render(<LoginForm />);

      await user.type(screen.getByLabelText('Usuario o correo'), 'ana');
      await user.type(screen.getByLabelText('Contraseña'), 'equivocada{Enter}');

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'El usuario o la contraseña no coinciden. Revísalos e inténtalo de nuevo.',
      );
      // Does not say which of the two is wrong, and does not blame a specific field.
      expect(screen.getByLabelText('Usuario o correo')).not.toBeInvalid();
      expect(screen.getByLabelText('Usuario o correo')).toHaveValue('ana');
      expect(screen.getByLabelText('Contraseña')).toHaveValue('equivocada');
    });

    it('explains rate limiting without technical codes', async () => {
      const user = userEvent.setup();
      mocks.signIn.mockRejectedValue(
        new ApiError({
          status: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          retryAfterSeconds: 60,
        }),
      );
      render(<LoginForm />);

      await user.type(screen.getByLabelText('Usuario o correo'), 'ana');
      await user.type(screen.getByLabelText('Contraseña'), 'secreto123{Enter}');

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.',
      );
      expect(alert).not.toHaveTextContent(/429|RATE_LIMITED|Too many/);
    });

    it('explains that signing in needs a connection when the request cannot reach the server', async () => {
      const user = userEvent.setup();
      mocks.signIn.mockRejectedValue(new NetworkError('unreachable'));
      render(<LoginForm />);

      await user.type(screen.getByLabelText('Usuario o correo'), 'ana');
      await user.type(screen.getByLabelText('Contraseña'), 'secreto123{Enter}');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Iniciar sesión necesita internet/,
      );
    });

    it('replaces the previous server error when the next attempt starts', async () => {
      const user = userEvent.setup();
      mocks.signIn
        .mockRejectedValueOnce(new ApiError({ status: 401, code: 'UNAUTHENTICATED', message: 'x' }))
        .mockResolvedValueOnce({ kind: 'signed-in' });
      render(<LoginForm />);

      await user.type(screen.getByLabelText('Usuario o correo'), 'ana');
      await user.type(screen.getByLabelText('Contraseña'), 'mala{Enter}');
      await screen.findByRole('alert');

      await user.type(screen.getByLabelText('Contraseña'), '{Enter}');

      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      expect(mocks.signIn).toHaveBeenCalledTimes(2);
    });
  });

  describe('notices', () => {
    it('says up front that the screen needs a connection when the device is offline', () => {
      mocks.network = { connected: false, serverReachable: true };
      render(<LoginForm />);
      expect(screen.getByRole('status')).toHaveTextContent(/Sin conexión.*necesita internet/);
    });

    it('explains an expired session and that local changes are safe', () => {
      mocks.state = { status: 'guest', notice: 'expired', user: ANA };
      render(<LoginForm />);
      expect(screen.getByText('Tu sesión terminó')).toBeInTheDocument();
      expect(
        screen.getByText(/Tus cambios siguen guardados en este\s+dispositivo/),
      ).toBeInTheDocument();
    });
  });

  describe('another account with unsent changes on this device', () => {
    const conflict: SignInResult = { kind: 'account-conflict', previousUser: ANA, pending: 3 };

    async function signInAsSomeoneElse() {
      const user = userEvent.setup();
      mocks.signIn.mockResolvedValue(conflict);
      render(<LoginForm />);
      await user.type(screen.getByLabelText('Usuario o correo'), 'beto');
      await user.type(screen.getByLabelText('Contraseña'), 'secreto123{Enter}');
      return { user, dialog: await screen.findByRole('alertdialog') };
    }

    it('warns with the exact count and the account name, focusing "Cancelar"', async () => {
      const { dialog } = await signInAsSomeoneElse();

      expect(dialog).toHaveAccessibleName('¿Entrar con otra cuenta?');
      expect(dialog).toHaveTextContent(
        'En este dispositivo hay 3 cambios sin enviar de la cuenta «ana».',
      );
      await waitFor(() =>
        expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus(),
      );
      expect(mocks.confirmAccountSwitch).not.toHaveBeenCalled();
    });

    it("keeps the other account's data when cancelled", async () => {
      const { user, dialog } = await signInAsSomeoneElse();

      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(mocks.cancelAccountSwitch).toHaveBeenCalledTimes(1);
      expect(mocks.confirmAccountSwitch).not.toHaveBeenCalled();
    });

    it('cancels with Escape', async () => {
      const { user } = await signInAsSomeoneElse();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(mocks.cancelAccountSwitch).toHaveBeenCalledTimes(1);
      expect(mocks.confirmAccountSwitch).not.toHaveBeenCalled();
    });

    it('continues only after the explicit destructive confirmation', async () => {
      const { user, dialog } = await signInAsSomeoneElse();

      await user.click(
        within(dialog).getByRole('button', { name: 'Entrar y perder esos cambios' }),
      );

      await waitFor(() => expect(mocks.confirmAccountSwitch).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    });
  });

  describe('arriving from a shared list', () => {
    const next = '/compartida/?t=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';
    const query = `?next=${encodeURIComponent(next)}`;

    afterEach(() => window.history.replaceState(null, '', '/'));

    it('login says why an account is needed and the link to registro keeps the way back', async () => {
      window.history.replaceState(null, '', `/login/${query}`);
      render(<LoginForm />);

      expect(await screen.findByText(SHARED_INTRO)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
        'href',
        `/registro/${query}`,
      );
    });

    it('registro does the same towards login', async () => {
      window.history.replaceState(null, '', `/registro/${query}`);
      render(<RegisterForm />);

      expect(await screen.findByText(SHARED_INTRO)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute(
        'href',
        `/login/${query}`,
      );
    });

    it('an unsafe return target is dropped from the links', async () => {
      window.history.replaceState(null, '', '/login/?next=%2F%2Fevil.test');
      render(<LoginForm />);

      await waitFor(() =>
        expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
          'href',
          '/registro/',
        ),
      );
      expect(screen.queryByText(SHARED_INTRO)).toBeNull();
    });
  });

  describe('arriving to save a shared recipe', () => {
    const next = '/receta-compartida/?t=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';
    const query = `?next=${encodeURIComponent(next)}`;

    afterEach(() => window.history.replaceState(null, '', '/'));

    it('login and registro say why an account is needed and keep the way back', async () => {
      window.history.replaceState(null, '', `/login/${query}`);
      const { unmount } = render(<LoginForm />);
      expect(await screen.findByText(SHARED_RECIPE_INTRO)).toBeInTheDocument();
      expect(screen.queryByText(SHARED_INTRO)).toBeNull();
      expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
        'href',
        `/registro/${query}`,
      );
      unmount();

      window.history.replaceState(null, '', `/registro/${query}`);
      render(<RegisterForm />);
      expect(await screen.findByText(SHARED_RECIPE_INTRO)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute(
        'href',
        `/login/${query}`,
      );
    });
  });
});
