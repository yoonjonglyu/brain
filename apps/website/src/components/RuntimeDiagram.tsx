import React, { useState } from 'react';
import { Badge, Button, Tag } from 'asharyu-design-react';
import { RUNTIME_NODES, type Locale } from '../data/content';

interface RuntimeDiagramProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

export const RuntimeDiagram: React.FC<RuntimeDiagramProps> = ({ locale, onOpenDoc }) => {
  const [selectedId, setSelectedId] = useState<string>('terminal');
  const leftNodes = RUNTIME_NODES.filter((n) => n.side === 'left');
  const rightNodes = RUNTIME_NODES.filter((n) => n.side === 'right');
  const active = RUNTIME_NODES.find((n) => n.id === selectedId) || RUNTIME_NODES[0];

  return (
    <section
      className="site-diagram-wrap"
      aria-label={locale === 'ko' ? '단일 로컬 런타임 구성도' : 'Single local runtime diagram'}
    >
      <div className="site-diagram-frame">
        <div className="site-diagram-grid">
          <div className="site-diagram-col">
            {leftNodes.map((node) => (
              <button
                key={node.id}
                type="button"
                className="site-node-btn"
                aria-pressed={selectedId === node.id}
                onClick={() => setSelectedId(node.id)}
              >
                <span className="site-node-title">{node.label[locale]}</span>
                <span className="site-node-meta">{node.meta}</span>
              </button>
            ))}
          </div>

          <div className="site-core-hub">
            <img src="./aria-logo.png" alt="Brain Core Emblem" />
            <span className="site-mono" style={{ fontSize: '0.75rem' }}>ryuis-brain/runtime</span>
            <strong className="site-serif" style={{ fontSize: '1.15rem' }}>
              {locale === 'ko' ? '단일 로컬 런타임' : 'One Local Runtime'}
            </strong>
            <Badge variant="water">383 TS · 0-SCC · 6 Layers</Badge>
          </div>

          <div className="site-diagram-col">
            {rightNodes.map((node) => (
              <button
                key={node.id}
                type="button"
                className="site-node-btn"
                aria-pressed={selectedId === node.id}
                onClick={() => setSelectedId(node.id)}
              >
                <span className="site-node-title">{node.label[locale]}</span>
                <span className="site-node-meta">{node.meta}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="site-diagram-detail" role="region" aria-live="polite">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-fine)', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--asharyu-spacing-fine)', flexWrap: 'wrap' }}>
              <Tag variant="wood">{active.label[locale]}</Tag>
              <span className="site-mono site-muted" style={{ fontSize: '0.8rem' }}>{active.meta}</span>
            </div>
            <p style={{ margin: 0 }}>{active.summary[locale]}</p>
            <p className="site-muted" style={{ margin: 0, fontSize: '0.9rem' }}>{active.boundary[locale]}</p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-moderate)', minWidth: 0 }}>
            <pre className="site-code-block"><code>{active.command}</code></pre>
            <div>
              <Button variant="secondary" size="sm" onClick={() => onOpenDoc(active.docSlug)}>
                {locale === 'ko' ? '관련 문서 보기' : 'Read guide'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
