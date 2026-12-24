export interface CodeGraphNode {
  id: string;
  kind: 'file' | 'function' | 'class' | 'interface' | 'type' | 'const' | 'method' | 'module';
  name: string;
  file: string;
  line: number;
  exported?: boolean;
  language?: string;
}

export interface CodeGraphEdge {
  from: string;
  to: string;
  kind: 'imports' | 'defines' | 'calls' | 'extends' | 'implements' | 'exports';
  line?: number;
}

export interface CodeGraphStats {
  files: number;
  nodes: number;
  edges: number;
  symbols: number;
  languages: Record<string, number>;
  elapsedMs: number;
  rootDir: string;
}

import type { BrainPluginManifest } from '@ryuislabs/brain-plugin-sdk';

declare const plugin: BrainPluginManifest;
export default plugin;
export { CodeGraph } from './src/graph.js';
export { parseSourceFile } from './src/parser.js';
