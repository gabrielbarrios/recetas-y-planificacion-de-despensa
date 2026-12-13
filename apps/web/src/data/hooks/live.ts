'use client';

import { useEffect, useState, type DependencyList } from 'react';

type Subscribe<T> = (onChange: (value: T) => void) => () => void;

/**
 * Value of a live query of the local database. `undefined` until the first
 * emission, so screens can tell "loading" from "empty".
 */
export function useLiveValue<T>(subscribe: Subscribe<T>, deps: DependencyList): T | undefined {
  const [state, setState] = useState<{ value: T } | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribe((value) => {
      if (active) setState({ value });
    });
    return () => {
      active = false;
      unsubscribe();
      setState(null);
    };
    // The caller lists what the subscription depends on.
  }, deps);

  return state?.value;
}
