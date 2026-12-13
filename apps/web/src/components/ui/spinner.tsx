import { LoaderCircle } from 'lucide-react';
import { cx } from './cx';

/** Decorative loading indicator; the text next to it carries the meaning. */
export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <LoaderCircle
      aria-hidden="true"
      size={size}
      className={cx('shrink-0 animate-spin', className)}
    />
  );
}
