import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SharedListScreen } from '@/components/features/shared-list/shared-list-screen';

// A shared list is nobody's business but its members': never indexed.
export const metadata: Metadata = {
  title: 'Lista compartida',
  robots: { index: false, follow: false },
};

// The token comes in the query string (static export: no dynamic segments).
export default function SharedListPage() {
  return (
    <Suspense fallback={null}>
      <SharedListScreen />
    </Suspense>
  );
}
