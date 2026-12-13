/**
 * The only module that knows whether the app runs in a browser or inside the
 * Capacitor WebView (ARCHITECTURE §5). Everything else asks this layer.
 */

export type RuntimePlatform = 'web' | 'android';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

function capacitor(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True inside the Capacitor shell, where the files ship with the APK. */
export function isNativeApp(): boolean {
  return capacitor()?.isNativePlatform?.() === true;
}

export function getRuntimePlatform(): RuntimePlatform {
  return isNativeApp() ? 'android' : 'web';
}
