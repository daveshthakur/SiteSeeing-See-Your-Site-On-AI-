import { useCallback, useEffect, useState } from 'react';

export type AppRoute = 'landing' | 'app' | 'signin' | 'report';

export interface ParsedHashRoute {
  route: AppRoute;
  autoMock: boolean;
  tab: string | null;
  reportToken: string | null;
}

function parseHash(rawHash: string): ParsedHashRoute {
  const cleaned = (rawHash || '').replace(/^#/, '');
  const [pathPart, queryPart = ''] = cleaned.split('?');
  const normalizedPath = (pathPart || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(queryPart);

  if (normalizedPath.startsWith('/report/')) {
    const token = normalizedPath.slice('/report/'.length).trim();
    if (token) {
      return {
        route: 'report',
        autoMock: false,
        tab: null,
        reportToken: token,
      };
    }
  }

  if (normalizedPath === '/signin' || normalizedPath === '/sign-in') {
    return {
      route: 'signin',
      autoMock: false,
      tab: null,
      reportToken: null,
    };
  }

  if (normalizedPath === '/app' || normalizedPath.startsWith('/app/')) {
    const subTab = normalizedPath.startsWith('/app/')
      ? normalizedPath.slice('/app/'.length)
      : params.get('tab');
    return {
      route: 'app',
      autoMock: params.get('mock') === '1' || params.get('mock') === 'true',
      tab: subTab || null,
      reportToken: null,
    };
  }

  return {
    route: 'landing',
    autoMock: false,
    tab: null,
    reportToken: null,
  };
}

export function useHashRoute() {
  const [state, setState] = useState<ParsedHashRoute>(() =>
    typeof window !== 'undefined'
      ? parseHash(window.location.hash)
      : { route: 'landing', autoMock: false, tab: null, reportToken: null }
  );

  useEffect(() => {
    const onHashChange = () => {
      setState(parseHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateToLanding = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash !== '#/' && window.location.hash !== '') {
      window.location.hash = '#/';
    } else {
      setState({ route: 'landing', autoMock: false, tab: null, reportToken: null });
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToSignIn = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash !== '#/signin') {
      window.location.hash = '#/signin';
    } else {
      setState({ route: 'signin', autoMock: false, tab: null, reportToken: null });
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToApp = useCallback((opts?: { mock?: boolean; tab?: string }) => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (opts?.mock) params.set('mock', '1');
    if (opts?.tab) params.set('tab', opts.tab);
    const qs = params.toString();
    const targetHash = qs ? `#/app?${qs}` : '#/app';
    if (window.location.hash === targetHash) {
      setState(parseHash(targetHash));
    } else {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return {
    ...state,
    navigateToLanding,
    navigateToSignIn,
    navigateToApp,
  };
}
