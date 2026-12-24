export function analyzeCommitStreams(
  logText: string,
  options?: { limit?: number }
): {
  commitsAnalyzed: number;
  hotspots: Array<{ file: string; touches: number }>;
  coupledPairs: Array<{ pair: string; coChanges: number }>;
};
declare const plugin: Record<string, any>;
export default plugin;
