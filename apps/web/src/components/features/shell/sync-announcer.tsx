'use client';

import { useEffect, useRef, useState } from 'react';
import { plural } from '@/components/ui';
import { useSyncStatus } from '@/data';

/**
 * Polite live region for significant sync changes only (DESIGN_SYSTEM §5.21,
 * §7.6): going offline, coming back and being up to date, errors and
 * conflicts. Routine syncing → synced cycles are never announced.
 */
export function SyncAnnouncer() {
  const { indicator } = useSyncStatus();
  const [message, setMessage] = useState('');
  const previousKind = useRef(indicator.kind);
  const wasOffline = useRef(indicator.kind === 'offline');
  const conflictCount = indicator.kind === 'conflict' ? indicator.count : 0;

  useEffect(() => {
    const before = previousKind.current;
    previousKind.current = indicator.kind;
    if (before === indicator.kind && indicator.kind !== 'conflict') return;

    if (indicator.kind === 'offline') {
      wasOffline.current = true;
      setMessage('Sin conexión. Tus cambios se guardan en este dispositivo.');
    } else if (indicator.kind === 'synced' && wasOffline.current) {
      wasOffline.current = false;
      setMessage('Conexión recuperada. Todo sincronizado.');
    } else if (indicator.kind === 'error') {
      setMessage('No pudimos enviar tus cambios. Siguen guardados en este dispositivo.');
    } else if (indicator.kind === 'conflict') {
      setMessage(`${plural(conflictCount, 'conflicto', 'conflictos')} por revisar`);
    }
  }, [indicator.kind, conflictCount]);

  // Present (empty) from the first render; only its text changes.
  return (
    <div aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}
