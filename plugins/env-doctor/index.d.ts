export interface EnvKeyMeta {
  present: boolean;
  empty: boolean;
  placeholder: boolean;
  valueLength: number;
}

export function parseEnvFileKeys(filePath: string): Map<string, EnvKeyMeta> | null;

declare const plugin: Record<string, any>;
export default plugin;
