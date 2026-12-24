# `@ryuislabs/brain-plugin-markdown-vault`

Zero-dependency read-only Markdown/Obsidian vault analyzer for Brain.

## Tools (`markdown_vault`)
- `indexVaultAsync({ rootDir, maxFiles? })`: Index `.md` files and summarize notes, top tags, orphans, and broken links.
- `searchNotesAsync({ rootDir, query?, tag?, limit? })`: Search notes by text or frontmatter/inline `#tag`.
- `getBacklinksAsync({ rootDir, noteName })`: Inspect incoming backlinks and outgoing `[[wikilinks]]`.
- `findBrokenAndOrphanLinksAsync({ rootDir, limit? })`: Find unresolved `[[wikilinks]]` and orphan notes.

## Test
```bash
node --test test.mjs
```
