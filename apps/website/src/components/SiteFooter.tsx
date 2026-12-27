import React from 'react';
import { GITHUB_URL, NPM_URL, RELEASES_URL, SITE_VERSION, type Locale } from '../data/content';

interface SiteFooterProps {
  locale: Locale;
}

export const SiteFooter: React.FC<SiteFooterProps> = ({ locale }) => {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div>
          <span className="site-serif" style={{ fontWeight: 600 }}>Brain</span>
          <span className="site-mono site-muted" style={{ marginLeft: 'var(--asharyu-spacing-fine)', fontSize: '0.82rem' }}>
            {SITE_VERSION} · GPL-3.0-or-later
          </span>
        </div>
        <div className="site-footer-links">
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
          <a href={NPM_URL} target="_blank" rel="noreferrer">npm (ryuis-brain)</a>
          <a href={RELEASES_URL} target="_blank" rel="noreferrer">
            {locale === 'ko' ? '릴리스 노트' : 'Release notes'}
          </a>
          <a href="./llms.txt">llms.txt</a>
          <a href="https://docs.ryuislabs.com/" target="_blank" rel="noreferrer">
            {locale === 'ko' ? 'Asharyu 디자인 시스템' : 'Asharyu Design System'}
          </a>
        </div>
      </div>
    </footer>
  );
};
