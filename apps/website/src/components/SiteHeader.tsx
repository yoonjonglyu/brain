import React, { useEffect, useState } from 'react';
import { Badge, Button } from 'asharyu-design-react';
import { SITE_VERSION, type Locale, type Theme } from '../data/content';

interface SiteHeaderProps {
  route: string;
  locale: Locale;
  theme: Theme;
  onNavigate: (hash: string) => void;
  onToggleLocale: () => void;
  onToggleTheme: () => void;
}

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  route,
  locale,
  theme,
  onNavigate,
  onToggleLocale,
  onToggleTheme,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const navItems = [
    { hash: '#/', label: locale === 'ko' ? '개요' : 'Overview', active: route === '/' || route === '' },
    { hash: '#/docs/quickstart', label: locale === 'ko' ? '빠른 시작' : 'Quickstart', active: route === '/docs/quickstart' },
    { hash: '#/docs/action-deck', label: 'Action Deck', active: route === '/docs/action-deck' },
    { hash: '#/docs/dolls', label: 'Dolls', active: route === '/docs/dolls' },
    { hash: '#/docs/architecture', label: locale === 'ko' ? '아키텍처' : 'Architecture', active: route === '/docs/architecture' },
    { hash: '#/docs/cockpit', label: locale === 'ko' ? '문서' : 'Docs', active: route.startsWith('/docs') && route !== '/docs/quickstart' && route !== '/docs/action-deck' && route !== '/docs/dolls' && route !== '/docs/architecture' },
  ];

  const handleLinkClick = (hash: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    setMenuOpen(false);
    onNavigate(hash);
  };

  return (
    <header className="site-header">
      <a className="site-skip-link" href="#main-content">
        {locale === 'ko' ? '본문으로 건너뛰기' : 'Skip to main content'}
      </a>
      <div className="site-header-inner">
        <a href="#/" className="site-brand" onClick={handleLinkClick('#/')}>
          <img src="./aria-logo.png" alt="Brain × Aria" />
          <span className="site-brand-name">Brain</span>
          <Badge variant="wood">{SITE_VERSION}</Badge>
        </a>

        <nav className="site-nav-desktop" aria-label={locale === 'ko' ? '주요 메뉴' : 'Primary navigation'}>
          {navItems.map((item) => (
            <a
              key={item.hash}
              href={item.hash}
              className="site-nav-link"
              aria-current={item.active ? 'page' : undefined}
              onClick={handleLinkClick(item.hash)}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="site-header-actions">
          <button
            type="button"
            className="site-control-btn"
            onClick={onToggleLocale}
            aria-label={locale === 'ko' ? 'Switch language to English' : '한국어로 전환'}
            title={locale === 'ko' ? 'Switch to English' : '한국어로 전환'}
          >
            {locale === 'ko' ? 'EN' : 'KR'}
          </button>
          <button
            type="button"
            className="site-control-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'light' ? (locale === 'ko' ? '다크 모드(陰)로 전환' : 'Switch to dark theme') : (locale === 'ko' ? '라이트 모드(陽)로 전환' : 'Switch to light theme')}
            aria-pressed={theme === 'dark'}
          >
            {theme === 'light' ? '陰' : '陽'}
          </button>
          <div className="site-mobile-menu-btn">
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-drawer"
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              {menuOpen ? (locale === 'ko' ? '닫기' : 'Close') : (locale === 'ko' ? '메뉴' : 'Menu')}
            </Button>
          </div>
        </div>
      </div>

      <nav
        id="mobile-nav-drawer"
        className={`site-mobile-drawer ${menuOpen ? 'open' : ''}`}
        aria-label={locale === 'ko' ? '모바일 메뉴' : 'Mobile navigation'}
      >
        {navItems.map((item) => (
          <a
            key={item.hash}
            href={item.hash}
            className="site-nav-link"
            aria-current={item.active ? 'page' : undefined}
            onClick={handleLinkClick(item.hash)}
          >
            {item.label}
          </a>
        ))}
      </nav>
    </header>
  );
};
