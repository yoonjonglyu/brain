import React, { useEffect, useState } from 'react';
import { SiteHeader } from './components/SiteHeader';
import { SiteFooter } from './components/SiteFooter';
import { LandingPage } from './pages/LandingPage';
import { DocsPage } from './pages/DocsPage';
import type { Locale, Theme } from './data/content';

function getInitialRoute(): string {
  const raw = window.location.hash.replace(/^#/, '');
  return raw || '/';
}

const LOCALE_STORAGE_KEY = 'brain_locale';
const LEGACY_LOCALE_STORAGE_KEY = 'brain-site-locale';

function getInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'ko' || saved === 'en') return saved;
    const legacy = localStorage.getItem(LEGACY_LOCALE_STORAGE_KEY);
    if (legacy === 'ko' || legacy === 'en') {
      localStorage.setItem(LOCALE_STORAGE_KEY, legacy);
      return legacy;
    }
  } catch {}
  return 'ko';
}

function getInitialTheme(): Theme {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return 'light';
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<string>(getInitialRoute);
  const [locale, setLocale] = useState<Locale>(getInitialLocale);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(getInitialRoute());
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('lang', locale);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {}
  }, [locale]);

  useEffect(() => {
    const isDocs = route.startsWith('/docs');
    document.title = isDocs
      ? locale === 'ko'
        ? 'Brain 문서 — 로컬 퍼스트 퍼스널 AGI 하네스'
        : 'Brain Docs — Local-First Personal AGI Harness'
      : locale === 'ko'
        ? 'Brain — 로컬 퍼스트 퍼스널 AGI 하네스'
        : 'Brain — Local-First Personal AGI Harness';
  }, [locale, route]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('brain-site-theme', theme);
    } catch {}
  }, [theme]);

  const navigate = (hash: string) => {
    window.location.hash = hash;
    setRoute(hash.replace(/^#/, '') || '/');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const openDoc = (slug: string) => navigate(`#/docs/${slug}`);

  const docMatch = route.match(/^\/docs(?:\/([^/]+))?$/);
  const activeDocSlug = docMatch ? docMatch[1] || 'quickstart' : null;

  return (
    <>
      <SiteHeader
        route={route}
        locale={locale}
        theme={theme}
        onNavigate={navigate}
        onToggleLocale={() => setLocale((prev) => (prev === 'ko' ? 'en' : 'ko'))}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
      />

      <main id="main-content" className="site-main">
        {activeDocSlug ? (
          <DocsPage slug={activeDocSlug} locale={locale} onSelectDoc={openDoc} />
        ) : (
          <LandingPage locale={locale} onOpenDoc={openDoc} />
        )}
      </main>

      <SiteFooter locale={locale} />
    </>
  );
};

export default App;
