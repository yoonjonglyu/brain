# `@ryuislabs/brain-plugin-rss-briefing`

Zero-dependency RSS 2.0 and Atom feed parser and multi-feed briefing aggregator for Brain.

## Tools (`rss_briefing`)
- `parseFeedXmlAsync({ xml, limit?, keyword? })`: Parse RSS 2.0 or Atom XML directly.
- `fetchFeedAsync({ url, limit?, keyword?, timeoutMs? })`: Fetch and parse a feed over HTTP(S).
- `buildBriefingAsync({ urls, maxItemsPerFeed?, keyword? })`: Aggregate and deduplicate multiple feeds newest-first.

## Test
```bash
node --test test.mjs
```
