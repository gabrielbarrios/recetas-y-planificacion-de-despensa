'use client';

import { youtubeEmbedUrl, youtubeVideoId, youtubeWatchUrl } from '@despensa/shared';
import { ExternalLink, Play } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button, Dialog } from '@/components/ui';
import { useNetwork } from '@/data';

export interface RecipeVideoProps {
  /** Name of the recipe, for the dialog title and the player's title. */
  recipeName: string;
  /** Canonical YouTube link of the recipe; nothing is shown without a valid one. */
  videoUrl: string | null | undefined;
}

/** The text the dialog shows instead of the player when there is no connection. */
export const VIDEO_OFFLINE_TEXT = 'El video necesita internet. Conéctate y vuelve a intentarlo.';

/**
 * "Ver video" of a recipe (TASKS O.4): a button that opens the YouTube player
 * in a dialog. The player exists only while the dialog is open, so closing it
 * (Cerrar, Escape or a click outside) stops the video; focus goes back to the
 * button and the page stays where it was. Fullscreen is the player's own
 * button, allowed by the iframe. Without a connection the dialog explains it
 * instead of showing an empty player.
 */
export function RecipeVideo({ recipeName, videoUrl }: RecipeVideoProps) {
  const [isOpen, setOpen] = useState(false);
  // Only the device's connection matters here: YouTube may be reachable when our server is not.
  const { connected } = useNetwork();
  const id = videoUrl ? youtubeVideoId(videoUrl) : null;
  if (!id) return null;

  return (
    <section aria-labelledby="receta-ver-video">
      <h2 id="receta-ver-video" className="text-xl text-fg">
        Video
      </h2>
      <div className="mt-3">
        <Button
          variant="secondary"
          icon={<Play aria-hidden="true" size={20} />}
          onPress={() => setOpen(true)}
          className="w-full sm:w-auto"
        >
          Ver video
        </Button>
      </div>

      <Dialog isOpen={isOpen} onOpenChange={setOpen} title={`Video de ${recipeName}`} size="wide">
        {/* Rendered from `isOpen`, not left to the closing animation: the video stops at once. */}
        {isOpen ? (
          connected ? (
            <div className="flex flex-col gap-3">
              {/* 16:9, never taller than what fits under the title on a short screen. */}
              <div className="mx-auto w-full max-w-[max(16rem,calc((85dvh_-_10rem)*16/9))]">
                <iframe
                  src={youtubeEmbedUrl(id)}
                  title={`Video de ${recipeName} en YouTube`}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  // YouTube refuses to play embeds that send no referrer.
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="aspect-video w-full rounded-md border-0 bg-neutral-900"
                />
              </div>
              <a
                href={youtubeWatchUrl(id)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-sm text-sm font-medium text-link underline underline-offset-[3px] hover:decoration-2 sm:min-h-6"
              >
                Abrir en YouTube
                <span className="sr-only">, se abre en otra pestaña</span>
                <ExternalLink aria-hidden="true" size={16} />
              </a>
            </div>
          ) : (
            <Alert variant="warning" title="Sin conexión">
              {VIDEO_OFFLINE_TEXT}
            </Alert>
          )
        ) : null}
      </Dialog>
    </section>
  );
}
