// apps/api/src/endpoint-registry.ts
// Composable endpoint group registry, presets, separate-listener mount parser & dynamic loader.

import http from 'http';
import path from 'path';
import url from 'url';
import { pathToFileURL } from 'url';

export interface ApiRequestContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  pathname: string;
  method: string;
  parsedUrl: url.UrlWithParsedQuery;
  port: number;
  host: string;
  serverToken: string;
  authRequired: boolean;
}

export interface ApiEndpointGroup {
  /** Unique identifier (e.g. 'sessions', 'openai', 'saas', or custom name). */
  name: string;
  /** Human-readable description shown in /v1/endpoints. */
  description?: string;
  /** Route prefixes owned by this group (informational + fast-path matching). */
  prefixes: string[];
  /** Optional priority ordering (lower runs first, default 100). */
  order?: number;
  /** Optional paths that bypass the standard server-token gate (group handles its own auth). */
  isPublicPath?: (pathname: string, method: string) => boolean;
  /** Optional paths handled BEFORE the standard server-token gate (e.g. HMAC webhooks or tenant keys). */
  isCustomAuthPath?: (pathname: string, method: string) => boolean;
  /** Optional lifecycle hook invoked when the group is enabled on a server listener. */
  onStart?: (server: http.Server) => Promise<void> | void;
  /** Optional lifecycle hook invoked when the server listener stops. */
  onStop?: () => Promise<void> | void;
  /** Optional lifecycle hook invoked when an HTTP server listener is attached (e.g. WS upgrades). */
  attachServer?: (server: http.Server) => void;
  /** Main handler; return true if the request was handled. */
  handle: (ctx: ApiRequestContext) => Promise<boolean>;
}

export interface EndpointDescriptor {
  name: string;
  description: string;
  prefixes: string[];
  order: number;
  enabled: boolean;
  builtin: boolean;
}

export interface SeparateMountSpec {
  /** Endpoint preset or comma-separated group name(s) (e.g. 'saas', 'openai', 'yongyeon'). */
  target: string;
  /** Port number to bind (0 for ephemeral). */
  port: number;
  /** Optional bind host override. */
  host?: string;
  /** Optional cockpit static serving flag (default false on separate mounts). */
  enableCockpit?: boolean;
}

export const BUILTIN_ENDPOINT_NAMES = [
  'openai',
  'assistant',
  'sessions',
  'memory',
  'system',
  'webhooks',
  'desktop',
  'dashboard',
  'rsi',
  'deck',
  'dolls',
  'saas',
] as const;

export type BuiltinEndpointName = (typeof BUILTIN_ENDPOINT_NAMES)[number];

export const ENDPOINT_PRESETS: Record<string, string[]> = {
  local: [
    'openai',
    'assistant',
    'sessions',
    'memory',
    'system',
    'webhooks',
    'desktop',
    'dashboard',
    'rsi',
    'deck',
    'dolls',
  ],
  yongyeon: ['system', 'sessions', 'dashboard', 'dolls'],
  openai: ['system', 'openai'],
  saas: ['system', 'saas'],
  all: [...BUILTIN_ENDPOINT_NAMES],
};

/**
 * Resolve a preset / comma-separated list (with optional `-name` exclusions) into ordered unique group names.
 * Examples:
 * - 'local' -> all 11 local groups (no saas)
 * - 'local,-desktop' -> local without desktop
 * - 'yongyeon,saas' -> union of yongyeon preset and saas
 * - 'all,-rsi' -> all 12 built-in groups except rsi
 */
export function resolveEndpointSelection(
  spec?: string | string[],
  options: { enableSaas?: boolean } = {}
): string[] {
  const rawTokens = Array.isArray(spec)
    ? spec
    : typeof spec === 'string' && spec.trim()
      ? spec.split(',')
      : ['local'];

  const tokens = rawTokens.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const selected = new Set<string>();
  const excluded = new Set<string>();

  if (tokens.length === 0) {
    for (const n of ENDPOINT_PRESETS.local) selected.add(n);
  } else {
    let sawInclude = false;
    for (const token of tokens) {
      if (token.startsWith('-')) {
        const name = token.slice(1).trim();
        if (!name) continue;
        if (ENDPOINT_PRESETS[name]) {
          for (const n of ENDPOINT_PRESETS[name]) excluded.add(n);
        } else {
          excluded.add(name);
        }
        continue;
      }
      sawInclude = true;
      if (ENDPOINT_PRESETS[token]) {
        for (const n of ENDPOINT_PRESETS[token]) selected.add(n);
      } else {
        selected.add(token);
      }
    }
    if (!sawInclude) {
      for (const n of ENDPOINT_PRESETS.local) selected.add(n);
    }
  }

  if (options.enableSaas) {
    selected.add('saas');
    excluded.delete('saas');
  }

  for (const name of excluded) {
    selected.delete(name);
  }

  return Array.from(selected);
}

/**
 * Parse separate listener mount specs such as:
 *   'saas:3100'
 *   'openai:127.0.0.1:3101'
 *   'yongyeon:3002,saas:3100'
 */
export function parseMountSpecs(raw?: string | string[]): SeparateMountSpec[] {
  if (!raw) return [];
  const entries = (Array.isArray(raw) ? raw : raw.split(','))
    .map((s) => s.trim())
    .filter(Boolean);

  const specs: SeparateMountSpec[] = [];
  for (const entry of entries) {
    const parts = entry.split(':').map((p) => p.trim());
    if (parts.length === 2) {
      const port = Number(parts[1]);
      if (!parts[0] || !Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid mount spec "${entry}" (expected name:port or name:host:port)`);
      }
      specs.push({ target: parts[0], port });
      continue;
    }
    if (parts.length === 3) {
      const port = Number(parts[2]);
      if (!parts[0] || !parts[1] || !Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid mount spec "${entry}" (expected name:port or name:host:port)`);
      }
      specs.push({ target: parts[0], host: parts[1], port });
      continue;
    }
    // IPv6 host format e.g. saas:[::1]:3100
    const ipv6Match = entry.match(/^([^:]+):\[([^\]]+)\]:(\d+)$/);
    if (ipv6Match) {
      const port = Number(ipv6Match[3]);
      if (port >= 0 && port <= 65535) {
        specs.push({ target: ipv6Match[1], host: ipv6Match[2], port });
        continue;
      }
    }
    throw new Error(`Invalid mount spec "${entry}" (expected name:port or name:host:port)`);
  }
  return specs;
}

export interface ExtraEndpointLoaderContext {
  cwd?: string;
}

function isValidEndpointGroup(value: unknown): value is ApiEndpointGroup {
  if (!value || typeof value !== 'object') return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.name === 'string' &&
    g.name.trim().length > 0 &&
    Array.isArray(g.prefixes) &&
    typeof g.handle === 'function'
  );
}

/**
 * Dynamically load extra endpoint group modules from file paths (ESM).
 * Each module may export:
 *   - default: ApiEndpointGroup | ApiEndpointGroup[] | ((ctx) => ApiEndpointGroup | ApiEndpointGroup[])
 *   - or named `endpoint` / `endpoints` / `createEndpoint`
 */
export async function loadExtraEndpointModules(
  modulePaths: string[],
  ctx: ExtraEndpointLoaderContext = {}
): Promise<ApiEndpointGroup[]> {
  const baseDir = ctx.cwd || process.cwd();
  const loaded: ApiEndpointGroup[] = [];

  for (const rawPath of modulePaths) {
    const trimmed = rawPath.trim();
    if (!trimmed) continue;
    const resolved = path.isAbsolute(trimmed) ? trimmed : path.resolve(baseDir, trimmed);
    const mod: any = await import(pathToFileURL(resolved).href);
    const candidate = mod?.default ?? mod?.endpoint ?? mod?.endpoints ?? mod?.createEndpoint;
    const produced = typeof candidate === 'function' ? await candidate(ctx) : candidate;
    const list = Array.isArray(produced) ? produced : [produced];
    for (const item of list) {
      if (!isValidEndpointGroup(item)) {
        throw new Error(`Invalid endpoint group exported by "${trimmed}" (requires name, prefixes[], handle())`);
      }
      loaded.push(item);
    }
  }
  return loaded;
}

export class EndpointRegistry {
  private readonly groups = new Map<string, ApiEndpointGroup>();
  private readonly builtinNames = new Set<string>();
  private readonly enabledNames = new Set<string>();

  constructor(builtins: ApiEndpointGroup[] = []) {
    for (const g of builtins) {
      this.groups.set(g.name, g);
      this.builtinNames.add(g.name);
      this.enabledNames.add(g.name);
    }
  }

  public register(group: ApiEndpointGroup, options: { enabled?: boolean } = {}): void {
    this.groups.set(group.name, group);
    if (options.enabled !== false) {
      this.enabledNames.add(group.name);
    } else {
      this.enabledNames.delete(group.name);
    }
  }

  public unregister(name: string): boolean {
    this.enabledNames.delete(name);
    return this.groups.delete(name);
  }

  public enable(name: string): boolean {
    if (!this.groups.has(name)) return false;
    this.enabledNames.add(name);
    return true;
  }

  public disable(name: string): boolean {
    return this.enabledNames.delete(name);
  }

  public isEnabled(name: string): boolean {
    return this.enabledNames.has(name) && this.groups.has(name);
  }

  public applySelection(names: Iterable<string>): void {
    this.enabledNames.clear();
    for (const name of names) {
      if (this.groups.has(name)) {
        this.enabledNames.add(name);
      }
    }
  }

  public getEnabledGroups(): ApiEndpointGroup[] {
    return Array.from(this.enabledNames)
      .map((n) => this.groups.get(n))
      .filter((g): g is ApiEndpointGroup => Boolean(g))
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  public list(): EndpointDescriptor[] {
    return Array.from(this.groups.values())
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
      .map((g) => ({
        name: g.name,
        description: g.description || '',
        prefixes: g.prefixes,
        order: g.order ?? 100,
        enabled: this.enabledNames.has(g.name),
        builtin: this.builtinNames.has(g.name),
      }));
  }

  public listEnabledNames(): string[] {
    return this.getEnabledGroups().map((g) => g.name);
  }

  public isPublicPath(pathname: string, method: string): boolean {
    return this.getEnabledGroups().some((g) => g.isPublicPath?.(pathname, method) === true);
  }

  public isCustomAuthPath(pathname: string, method: string): boolean {
    return this.getEnabledGroups().some((g) => g.isCustomAuthPath?.(pathname, method) === true);
  }

  public async dispatch(ctx: ApiRequestContext): Promise<boolean> {
    for (const group of this.getEnabledGroups()) {
      if (await group.handle(ctx)) {
        return true;
      }
    }
    return false;
  }

  public async startEnabled(server: http.Server): Promise<void> {
    for (const group of this.getEnabledGroups()) {
      group.attachServer?.(server);
      await group.onStart?.(server);
    }
  }

  public async stopAll(): Promise<void> {
    for (const group of this.groups.values()) {
      await group.onStop?.();
    }
  }
}
