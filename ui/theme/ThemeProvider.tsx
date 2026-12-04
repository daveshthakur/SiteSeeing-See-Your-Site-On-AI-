import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  /** User-selected theme preference: System (default), Light, or Dark */
  preference: ThemePreference;
  /** Resolved active visual theme applied to the document */
  theme: ThemeMode;
  resolvedTheme: ThemeMode;
  setPreference: (next: ThemePreference) => void;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'siteseeing-theme';
const LEGACY_STORAGE_KEY = 'sightline-theme';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemTheme(): ThemeMode {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readInitialPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const saved =
      window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (saved === 'system' || saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Ignore storage restrictions in sandboxed iframes or private browsing
  }
  return 'system';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readInitialPreference);
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(getSystemTheme);
  const transitionTimerRef = useRef<number | null>(null);

  const resolvedTheme: ThemeMode = preference === 'system' ? systemTheme : preference;

  const triggerCrossfade = useCallback(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (root.getAttribute('data-motion') === 'off') return;
    root.classList.add('theme-transitioning');
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = window.setTimeout(() => {
      root.classList.remove('theme-transitioning');
      transitionTimerRef.current = null;
    }, 260);
  }, []);

  // Listen to live OS prefers-color-scheme changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      if (preference === 'system') {
        triggerCrossfade();
      }
      setSystemTheme(e.matches ? 'dark' : 'light');
    };

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    // Safari fallback
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, [preference, triggerCrossfade]);

  // Synchronize document class and localStorage safely
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolvedTheme);
    root.setAttribute('data-theme-pref', preference);

    try {
      window.localStorage.setItem(STORAGE_KEY, preference);
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Ignore storage unavailability
    }
  }, [preference, resolvedTheme]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      document.documentElement.classList.remove('theme-transitioning');
    };
  }, []);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      triggerCrossfade();
      setPreferenceState(next);
    },
    [triggerCrossfade]
  );

  const setTheme = useCallback(
    (next: ThemeMode) => {
      triggerCrossfade();
      setPreferenceState(next);
    },
    [triggerCrossfade]
  );

  const toggleTheme = useCallback(() => {
    triggerCrossfade();
    setPreferenceState(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [resolvedTheme, triggerCrossfade]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      theme: resolvedTheme,
      resolvedTheme,
      setPreference,
      setTheme,
      toggleTheme,
    }),
    [preference, resolvedTheme, setPreference, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
