import React, { useState } from 'react';
import { Alert, Button, Divider } from 'asharyu-design-react';
import { DOC_GROUPS, DOC_PAGES } from '../data/docs';
import type { Locale } from '../data/content';

interface DocsPageProps {
  slug: string;
  locale: Locale;
  onSelectDoc: (slug: string) => void;
}

const GROUP_ORDER: Array<'start' | 'interfaces' | 'ecosystem'> = ['start', 'interfaces', 'ecosystem'];

export const DocsPage: React.FC<DocsPageProps> = ({ slug, locale, onSelectDoc }) => {
  const [copiedIdx, setCopiedIdx] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const currentIndex = Math.max(0, DOC_PAGES.findIndex((p) => p.slug === slug));
  const page = DOC_PAGES[currentIndex] || DOC_PAGES[0];
  const prevPage = currentIndex > 0 ? DOC_PAGES[currentIndex - 1] : null;
  const nextPage = currentIndex < DOC_PAGES.length - 1 ? DOC_PAGES[currentIndex + 1] : null;

  const q = searchQuery.trim().toLowerCase();
  const matchesSearch = (p: (typeof DOC_PAGES)[number]) => {
    if (!q) return true;
    const hay = [
      p.title[locale],
      p.lead[locale],
      p.eyebrow[locale],
      ...p.sections.map((s) => s.heading[locale]),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  };

  const copyCode = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedIdx(id);
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      setCopiedIdx(null);
    }
  };

  const renderSearchBox = () => (
    <input
      type="search"
      className="site-docs-search"
      value={searchQuery}
      onChange={(e) => setSearchQuery(e.target.value)}
      placeholder={locale === 'ko' ? '문서 검색...' : 'Filter docs...'}
      aria-label={locale === 'ko' ? '문서 검색' : 'Filter documentation'}
    />
  );

  const renderSidebarLinks = (closeOnClick?: () => void) => {
    let totalMatches = 0;
    const groups = GROUP_ORDER.map((groupKey) => {
      const items = DOC_PAGES.filter((p) => p.group === groupKey && matchesSearch(p));
      totalMatches += items.length;
      if (items.length === 0) return null;
      return (
        <div key={groupKey} className="site-docs-group">
          <p className="site-docs-group-title">{DOC_GROUPS[groupKey][locale]}</p>
          {items.map((item) => (
            <a
              key={item.slug}
              href={`#/docs/${item.slug}`}
              className="site-docs-link"
              aria-current={item.slug === page.slug ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                onSelectDoc(item.slug);
                closeOnClick?.();
              }}
            >
              {item.title[locale]}
            </a>
          ))}
        </div>
      );
    });
    if (totalMatches === 0) {
      return <p className="site-muted" style={{ fontSize: '0.88rem', margin: 0 }}>{locale === 'ko' ? '일치하는 문서가 없습니다.' : 'No matching docs found.'}</p>;
    }
    return groups;
  };

  return (
    <div className="site-docs-shell">
      <aside className="site-docs-sidebar" aria-label={locale === 'ko' ? '문서 목차' : 'Documentation index'}>
        {renderSearchBox()}
        {renderSidebarLinks()}
      </aside>

      <details className="site-docs-mobile-index">
        <summary>{locale === 'ko' ? `문서 목차 · ${page.title[locale]}` : `Docs Index · ${page.title[locale]}`}</summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-base)', marginTop: 'var(--asharyu-spacing-moderate)' }}>
          {renderSearchBox()}
          {renderSidebarLinks()}
        </div>
      </details>

      <article className="site-docs-article">
        <header style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-moderate)' }}>
          <span className="site-eyebrow">{page.eyebrow[locale]}</span>
          <h1 className="site-docs-title">{page.title[locale]}</h1>
          <p className="site-muted" style={{ margin: 0, fontSize: '1.05rem', wordBreak: 'keep-all' }}>
            {page.lead[locale]}
          </p>
        </header>

        <Divider />

        {page.sections.map((section, idx) => (
          <section key={section.heading.en} className="site-docs-section">
            <h2>{section.heading[locale]}</h2>
            {section.body ? <p>{section.body[locale]}</p> : null}
            {section.bullets ? (
              <ul className="site-docs-list">
                {section.bullets[locale].map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            ) : null}
            {section.code ? (
              <div className="site-code-wrap">
                <div className="site-code-bar">
                  <span className="site-group-label">{section.code.label}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => copyCode(`${page.slug}-${idx}`, section.code!.content)}
                  >
                    {copiedIdx === `${page.slug}-${idx}`
                      ? (locale === 'ko' ? '복사됨' : 'Copied')
                      : (locale === 'ko' ? '복사' : 'Copy')}
                  </Button>
                </div>
                <pre className="site-code-block"><code>{section.code.content}</code></pre>
              </div>
            ) : null}
            {section.table ? (
              <div className="site-table-wrap">
                <table className="site-table">
                  <thead>
                    <tr>
                      {section.table.headers[locale].map((head) => (
                        <th key={head}>{head}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.table.rows[locale].map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className={cIdx === 0 ? 'site-mono' : undefined}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {section.callout ? (
              <Alert
                variant={section.callout.variant}
                title={section.callout.title[locale]}
                description={section.callout.text[locale]}
              />
            ) : null}
          </section>
        ))}

        <nav className="site-docs-pager" aria-label={locale === 'ko' ? '이전 및 다음 문서' : 'Previous and next guide'}>
          {prevPage ? (
            <a
              href={`#/docs/${prevPage.slug}`}
              className="site-pager-card"
              onClick={(e) => {
                e.preventDefault();
                onSelectDoc(prevPage.slug);
              }}
            >
              <span className="site-eyebrow">{locale === 'ko' ? '이전 문서' : 'Previous'}</span>
              <strong className="site-serif">{prevPage.title[locale]}</strong>
            </a>
          ) : (
            <div />
          )}
          {nextPage ? (
            <a
              href={`#/docs/${nextPage.slug}`}
              className="site-pager-card next"
              onClick={(e) => {
                e.preventDefault();
                onSelectDoc(nextPage.slug);
              }}
            >
              <span className="site-eyebrow">{locale === 'ko' ? '다음 문서' : 'Next'}</span>
              <strong className="site-serif">{nextPage.title[locale]}</strong>
            </a>
          ) : (
            <div />
          )}
        </nav>
      </article>
    </div>
  );
};
