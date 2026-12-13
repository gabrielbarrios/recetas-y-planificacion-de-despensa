import type { Core } from '@strapi/strapi';
import type { DespensaConfig } from '../../config/despensa';

interface AdvancedSettings {
  unique_email: boolean;
  allow_register: boolean;
  email_confirmation: boolean;
  email_reset_password: string | null;
  email_confirmation_redirection: string | null;
  default_role: string;
}

type GrantSettings = Record<string, { enabled?: boolean } & Record<string, unknown>>;

/**
 * Pins the users-permissions settings stored in the database to what version
 * 1 uses: open registration, unique email, no email confirmation (Q-01) and
 * local accounts only (no third-party providers).
 */
export async function syncAuthSettings(strapi: Core.Strapi): Promise<void> {
  const store = strapi.store({ type: 'plugin', name: 'users-permissions' });
  const { webUrl } = strapi.config.get<DespensaConfig>('despensa');

  const advanced = ((await store.get({ key: 'advanced' })) ?? {}) as Partial<AdvancedSettings>;
  await store.set({
    key: 'advanced',
    value: {
      ...advanced,
      unique_email: true,
      allow_register: true,
      email_confirmation: false,
      email_reset_password: `${webUrl}/restablecer/`,
      default_role: 'authenticated',
    },
  });

  const grant = ((await store.get({ key: 'grant' })) ?? {}) as GrantSettings;
  const next: GrantSettings = {};
  for (const [provider, settings] of Object.entries(grant)) {
    next[provider] = { ...settings, enabled: provider === 'email' };
  }
  await store.set({ key: 'grant', value: next });
}

/**
 * Pins the media library settings recipe images rely on: resized copies are
 * generated (the thumbnail of docs/API_SPECIFICATION.md §5), images are
 * recompressed, and photos taken with a phone are rotated upright from their
 * EXIF data, which browsers would otherwise have to honour on every display.
 */
export async function syncUploadSettings(strapi: Core.Strapi): Promise<void> {
  const store = strapi.store({ type: 'plugin', name: 'upload', key: 'settings' });
  const current = ((await store.get({})) ?? {}) as Record<string, unknown>;
  await store.set({
    value: {
      ...current,
      sizeOptimization: true,
      responsiveDimensions: true,
      autoOrientation: true,
    },
  });
}
