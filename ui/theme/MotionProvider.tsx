import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type MotionPreference = 'full' | 'calm' | 'off';

interface MotionContextValue {
  preference: MotionPreference;
  setPreference: (next: MotionPreference) => void;
  /** Standard UI easing cubic-bezier(0.2, 0.8, 0.2, 1) */
  easeSettle: readonly [number, number, number, number];
  /** Duration in seconds for quick interactive transitions (180ms Full / 150ms Calm / 0 Off) */
  durationFast: number;
  /** Duration in seconds for page transitions (200ms Full / 160ms Calm / 0 Off) */
  durationPage: number;
  /** Duration in seconds for drawer slide-in (240ms Full / 180ms Calm / 0 Off) */
  durationDrawer: number;
  /** Duration in seconds for scroll reveals (280ms Full / 180ms Calm / 0 Off) */
  durationReveal: number;
  /** True only in Full mode — enables particles, parallax, tilt, magnetic pull, translate rises */
  allowTranslate: boolean;
  /** True only in Full mode — enables interactive particle canvas & hero parallax */
  allowAmbient: boolean;
  isFull: boolean;
  isCalm: boolean;
  isOff: boolean;
}

const STORAGE_KEY = 'sightline_motion_preference';
const EASE_SETTLE: readonly [number, number, number, number] = [0.2, 0.8, 0.2, 1];

const MotionContext = createContext<MotionContextValue | null>(null);

function readInitialPreference(): MotionPreference {
  if (typeof window === 'undefined') return 'full';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'full' || saved === 'calm' || saved === 'off') {
      return saved;
    }
  } catch {
    // Ignore storage unavailability (sandboxed iframes / private browsing)
  }

  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return 'calm';
    }
  } catch {
    // Fallback to full if matchMedia throws
  }
  return 'full';
}

export function MotionProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<MotionPreference>(readInitialPreference);

  const setPreference = useCallback((next: MotionPreference) => {
    setPreferenceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage unavailability
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-motion', preference);
  }, [preference]);

  const value = useMemo<MotionContextValue>(
    () => ({
      preference,
      setPreference,
      easeSettle: EASE_SETTLE,
      durationFast: preference === 'full' ? 0.18 : preference === 'calm' ? 0.15 : 0,
      durationPage: preference === 'full' ? 0.2 : preference === 'calm' ? 0.16 : 0,
      durationDrawer: preference === 'full' ? 0.24 : preference === 'calm' ? 0.18 : 0,
      durationReveal: preference === 'full' ? 0.28 : preference === 'calm' ? 0.18 : 0,
      allowTranslate: preference === 'full',
      allowAmbient: preference === 'full',
      isFull: preference === 'full',
      isCalm: preference === 'calm',
      isOff: preference === 'off',
    }),
    [preference, setPreference]
  );

  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
}

export function useMotionPreference(): MotionContextValue {
  const ctx = useContext(MotionContext);
  if (!ctx) {
    throw new Error('useMotionPreference must be used within a MotionProvider');
  }
  return ctx;
}
