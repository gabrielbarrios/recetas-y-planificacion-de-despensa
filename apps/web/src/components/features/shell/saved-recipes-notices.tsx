'use client';

import { useEffect } from 'react';
import { showToast } from '@/components/ui';
import { useUnavailableSavedNotices, useWorkspace } from '@/data';

/**
 * Tells the user when a recipe they had saved stopped being available
 * (decision Q-05): its author deleted it or made it private. The notices are kept on the device until they are shown, so
 * one found while the app was in the background is not lost.
 */
export function SavedRecipesNotices() {
  const { savedRecipes } = useWorkspace();
  const notices = useUnavailableSavedNotices();

  useEffect(() => {
    if (!notices || notices.length === 0) return;
    for (const notice of notices) {
      showToast({
        variant: 'warning',
        message: `«${notice.name}» ya no está disponible. Su autor la eliminó o la hizo privada.`,
      });
    }
    void savedRecipes.acknowledgeUnavailable(notices.map((notice) => notice.recipeUid));
  }, [notices, savedRecipes]);

  return null;
}
