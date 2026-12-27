import assert from 'node:assert/strict';
import test from 'node:test';
import plugin, { parseFeedXml } from './index.js';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Tech Daily</title>
  <item>
    <title><![CDATA[Node 22 Released]]></title>
    <link>https://example.com/articles/node-22</link>
    <pubDate>Tue, 22 Dec 2026 09:00:00 GMT</pubDate>
    <description>Built-in WebSocket &amp; SQLite support.</description>
  </item>
  <item>
    <title>AI Agents Update</title>
    <link>https://example.com/articles/ai-agents</link>
    <pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate>
    <description>Voice &amp; live control patterns.</description>
  </item>
</channel></rss>`;

const SAMPLE_ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed>
  <title>Atom Feed</title>
  <entry>
    <title>Release v2.1</title>
    <link href="https://example.com/releases/v2-1" />
    <updated>2026-12-24T01:00:00Z</updated>
    <summary>Zero-dependency plugin updates.</summary>
  </entry>
</feed>`;

test('rss-briefing parses RSS 2.0 and Atom XML with newest-first sorting and keyword filter', async () => {
  const rss = parseFeedXml(SAMPLE_RSS);
  assert.equal(rss.format, 'rss');
  assert.equal(rss.feedTitle, 'Tech Daily');
  assert.equal(rss.count, 2);
  assert.equal(rss.items[0].title, 'AI Agents Update');
  assert.equal(rss.items[1].title, 'Node 22 Released');

  const filtered = await plugin.tools[0].execute.parseFeedXmlAsync({ xml: SAMPLE_RSS, keyword: 'sqlite' });
  assert.equal(filtered.count, 1);
  assert.equal(filtered.items[0].link, 'https://example.com/articles/node-22');

  const atom = parseFeedXml(SAMPLE_ATOM);
  assert.equal(atom.format, 'atom');
  assert.equal(atom.items[0].link, 'https://example.com/releases/v2-1');
});

test('rss-briefing strips javascript: and unanchored relative feed links', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Untrusted Feed</title>
  <item>
    <title>JS Link</title>
    <link>javascript:alert(1)</link>
  </item>
  <item>
    <title>Relative Link</title>
    <link>/articles/relative-only</link>
  </item>
</channel></rss>`;
  const parsed = parseFeedXml(xml);
  assert.equal(parsed.count, 2);
  assert.equal(parsed.items[0].link, '');
  assert.equal(parsed.items[1].link, '');
});
