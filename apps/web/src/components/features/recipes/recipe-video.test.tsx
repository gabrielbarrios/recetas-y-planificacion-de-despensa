import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as HooksModule from '@/data/hooks/index';
import { RecipeVideo, VIDEO_OFFLINE_TEXT } from './recipe-video';

const network = vi.hoisted(() => ({ connected: true, serverReachable: true }));

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useNetwork: () => network,
}));

const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const EMBED = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1';

function renderVideo(...args: [videoUrl?: string | null]) {
  const videoUrl = args.length === 0 ? WATCH : args[0];
  return render(<RecipeVideo recipeName="Mole de olla" videoUrl={videoUrl} />);
}

describe('RecipeVideo', () => {
  beforeEach(() => {
    network.connected = true;
    network.serverReachable = true;
  });

  it.each([null, undefined, '', 'https://vimeo.com/1'])(
    'shows nothing without a video (%s)',
    (url) => {
      const { container } = renderVideo(url as string | null | undefined);
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('"Ver video" opens the player in a dialog, fullscreen allowed', async () => {
    const user = userEvent.setup();
    renderVideo();
    expect(screen.getByRole('heading', { level: 2, name: 'Video' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ver video' }));

    const dialog = await screen.findByRole('dialog', { name: 'Video de Mole de olla' });
    const player = within(dialog).getByTitle('Video de Mole de olla en YouTube');
    expect(player.tagName).toBe('IFRAME');
    expect(player).toHaveAttribute('src', EMBED);
    expect(player).toHaveAttribute(
      'allow',
      'autoplay; encrypted-media; picture-in-picture; fullscreen',
    );
    expect(player).toHaveAttribute('allowfullscreen');
    const link = within(dialog).getByRole('link', {
      name: 'Abrir en YouTube, se abre en otra pestaña',
    });
    expect(link).toHaveAttribute('href', WATCH);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('"Cerrar" removes the player (the video stops) and returns focus to "Ver video"', async () => {
    const user = userEvent.setup();
    renderVideo();
    const button = screen.getByRole('button', { name: 'Ver video' });
    await user.click(button);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Cerrar' }));

    expect(screen.queryByTitle('Video de Mole de olla en YouTube')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('Escape closes it the same way', async () => {
    const user = userEvent.setup();
    renderVideo();
    const button = screen.getByRole('button', { name: 'Ver video' });
    button.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog');

    await user.keyboard('{Escape}');

    expect(screen.queryByTitle('Video de Mole de olla en YouTube')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('offline: the dialog explains it instead of an empty player', async () => {
    const user = userEvent.setup();
    network.connected = false;
    network.serverReachable = false;
    renderVideo();

    await user.click(screen.getByRole('button', { name: 'Ver video' }));

    const dialog = await screen.findByRole('dialog', { name: 'Video de Mole de olla' });
    expect(within(dialog).getByText(VIDEO_OFFLINE_TEXT)).toBeInTheDocument();
    expect(dialog.querySelector('iframe')).toBeNull();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
  });

  it('only the device connection matters: our server being down does not hide the player', async () => {
    const user = userEvent.setup();
    network.serverReachable = false;
    renderVideo();

    await user.click(screen.getByRole('button', { name: 'Ver video' }));

    expect(await screen.findByTitle('Video de Mole de olla en YouTube')).toBeInTheDocument();
  });
});
