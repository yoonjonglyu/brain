export function parseTableText(
  raw: string,
  format?: 'csv' | 'tsv' | 'jsonl' | 'ndjson'
): { headers: string[]; rows: Array<Record<string, any>> };
declare const plugin: Record<string, any>;
export default plugin;
