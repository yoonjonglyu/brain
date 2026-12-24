export interface VaultNoteSummary {
  name: string;
  key: string;
  relPath: string;
  title: string;
  tags: string[];
  outgoing: string[];
  excerpt: string;
}

export function scanMarkdownVault(
  rootDir: string,
  options?: { maxFiles?: number }
): {
  rootDir: string;
  notes: VaultNoteSummary[];
  brokenLinks: Array<{ from: string; missingTarget: string }>;
  orphans: string[];
};

declare const plugin: Record<string, any>;
export default plugin;
