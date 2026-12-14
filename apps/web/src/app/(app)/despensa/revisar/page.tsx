import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PantryReviewScreen } from '@/components/features/shopping/pantry-review-screen';

export const metadata: Metadata = { title: 'Revisa tu despensa' };

// The plan comes in the query string (static export: no dynamic segments),
// which is only known in the browser.
export default function PantryReviewPage() {
  return (
    <Suspense fallback={null}>
      <PantryReviewScreen />
    </Suspense>
  );
}
