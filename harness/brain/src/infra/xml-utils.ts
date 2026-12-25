// src/infra/xml-utils.ts
// Pure XML escaping & CDATA utilities shared by infra/cache and protocol/parser (zero upward imports)

export function escapeXml(str: string): string {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function safeCDATA(text: any): string {
  if (typeof text !== 'string') {
    text = String(text ?? '');
  }
  const escapedText = text.replace(/\]\]>/g, ']] ]]><![CDATA[');
  return `<![CDATA[\n${escapedText}\n]]>`;
}

export function unwrapCDATA(text: any): string {
  if (typeof text !== 'string') return '';
  let s = text.trim();
  if (s.startsWith('<![CDATA[')) {
    s = s.slice(9);
  }
  if (s.endsWith(']]>')) {
    s = s.slice(0, -3);
  }
  s = s.replace(/\]\] \]\]><!\[CDATA\[/g, ']]>');
  return s.trim();
}
