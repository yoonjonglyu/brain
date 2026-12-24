export interface FeedItem {
  title: string;
  link: string;
  publishedAt: string | null;
  summary: string;
  source: string | null;
}

export function parseFeedXml(
  xml: string,
  options?: { limit?: number; keyword?: string }
): {
  format: 'rss' | 'atom';
  feedTitle: string | null;
  count: number;
  items: FeedItem[];
};

declare const plugin: Record<string, any>;
export default plugin;
