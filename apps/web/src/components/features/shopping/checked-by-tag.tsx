import { UserRoundCheck } from 'lucide-react';
import { Badge } from '@/components/ui';

/** «marcado por ana»: what the tag says to screen readers. */
export function checkedByLabel(username: string): string {
  return `marcado por ${username}`;
}

/**
 * Who checked a product of a shared list: a small "@ana" badge. The text
 * carries the meaning (DESIGN_SYSTEM §5.20); screen readers hear "marcado por ana".
 */
export function CheckedByTag({ username }: { username: string }) {
  return (
    <Badge tone="info" icon={<UserRoundCheck />} className="max-w-full">
      <span aria-hidden="true" className="truncate">
        @{username}
      </span>
      <span className="sr-only">{checkedByLabel(username)}</span>
    </Badge>
  );
}
