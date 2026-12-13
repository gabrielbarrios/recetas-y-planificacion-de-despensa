import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PlanDetailScreen } from '@/components/features/plans/plan-detail-screen';

export const metadata: Metadata = { title: 'Plan' };

// The plan comes in the query string (static export: no dynamic segments),
// which is only known in the browser.
export default function PlanDetailPage() {
  return (
    <Suspense fallback={null}>
      <PlanDetailScreen />
    </Suspense>
  );
}
