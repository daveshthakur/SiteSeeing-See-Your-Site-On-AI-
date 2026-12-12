import { useCallback, useEffect, useState } from 'react';

export type AppRoute = 'landing' | 'app' | 'signin' | 'report' | 'about';

export interface ParsedHashRoute {
  route: AppRoute;
  autoMock: boolean;
  tab: string | null;
  reportToken: string | null;
}

function parseRouteLocation(rawHash: string, rawPathname = '/'): ParsedHashRoute {
  const cleanedHash = (rawHash || '').replace(/^#/, '');
  const [hashPathPart, queryPart = ''] = cleanedHash.split('?');
  const normalizedHashPath = (hashPathPart || '').replace(/\/+$/, '');
  const normalizedPathname = (rawPathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(queryPart);

  // Clean pathname or hash for /about
  if (normalizedHashPath === '/about' || (!normalizedHashPath && normalizedPathname === '/about')) {
    return {
      route: 'about',
      autoMock: false,
      tab: null,
      reportToken: null,
    };
  }

  // Clean pathname or hash for /report/:token
  const reportSource = normalizedHashPath.startsWith('/report/')
    ? normalizedHashPath
    : !normalizedHashPath && normalizedPathname.startsWith('/report/')
      ? normalizedPathname
      : null;
  if (reportSource) {
    const token = reportSource.slice('/report/'.length).trim();
    if (token) {
      return {
        route: 'report',
        autoMock: false,
        tab: null,
        reportToken: token,
      };
    }
  }

  if (normalizedHashPath === '/signin' || normalizedHashPath === '/sign-in') {
    return {
      route: 'signin',
      autoMock: false,
      tab: null,
      reportToken: null,
    };
  }

  if (normalizedHashPath === '/app' || normalizedHashPath.startsWith('/app/')) {
    const subTab = normalizedHashPath.startsWith('/app/')
      ? normalizedHashPath.slice('/app/'.length)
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

function readWindowRoute(): ParsedHashRoute {
  if (typeof window === 'undefined') {
    return { route: 'landing', autoMock: false, tab: null, reportToken: null };
  }
  return parseRouteLocation(window.location.hash, window.location.pathname);
}

export function useHashRoute() {
  const [state, setState] = useState<ParsedHashRoute>(readWindowRoute);

  useEffect(() => {
    const syncRoute = () => {
      setState(readWindowRoute());
    };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  const navigateToLanding = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    } else if (window.location.hash !== '#/' && window.location.hash !== '') {
      window.location.hash = '#/';
    }
    setState({ route: 'landing', autoMock: false, tab: null, reportToken: null });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToAbout = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== '/about' || window.location.hash) {
      window.history.pushState({}, '', '/about');
    }
    setState({ route: 'about', autoMock: false, tab: null, reportToken: null });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToSignIn = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/#/signin');
    } else if (window.location.hash !== '#/signin') {
      window.location.hash = '#/signin';
    }
    setState({ route: 'signin', autoMock: false, tab: null, reportToken: null });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToApp = useCallback((opts?: { mock?: boolean; tab?: string }) => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (opts?.mock) params.set('mock', '1');
    if (opts?.tab) params.set('tab', opts.tab);
    const qs = params.toString();
    const targetHash = qs ? `#/app?${qs}` : '#/app';
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', `/${targetHash}`);
    } else if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    setState(parseRouteLocation(targetHash, '/'));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return {
    ...state,
    navigateToLanding,
    navigateToAbout,
    navigateToSignIn,
    navigateToApp,
  };
}
