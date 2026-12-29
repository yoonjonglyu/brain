// src/commands/identity.ts
// Scoped, short-lived, individually revocable Agent Identity management (/identity)

import agentIdentityStore from '../infra/agent-identity.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

function readOpt(tokens: string[], name: string): string | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === `--${name}` && tokens[i + 1] && !tokens[i + 1].startsWith('--')) {
      return tokens[i + 1];
    }
    if (t.startsWith(`--${name}=`)) {
      return t.slice(name.length + 3);
    }
  }
  return undefined;
}

function splitCsv(raw?: string): string[] | null {
  if (!raw || !raw.trim()) return null;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null;
}

export const identityHandler: SlashCommandHandler = {
  name: 'identity',
  aliases: ['id'],
  description: 'Manage scoped short-lived Agent Identities (/identity issue|list|bind|unbind|revoke)',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawTokens = String(ctx?.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const tokens = args.length > 0 ? args : rawTokens.slice(1);
    const sub = (tokens[0] || 'list').toLowerCase();
    const session = ctx.session;

    if (sub === 'issue') {
      const label = readOpt(tokens, 'label') || readOpt(rawTokens, 'label') || 'delegated-agent';
      const ttlRaw = readOpt(tokens, 'ttl') || readOpt(rawTokens, 'ttl');
      const tierRaw = readOpt(tokens, 'max-tier') || readOpt(rawTokens, 'max-tier');
      const skills = splitCsv(readOpt(tokens, 'skills') || readOpt(rawTokens, 'skills'));
      const paths = splitCsv(readOpt(tokens, 'paths') || readOpt(rawTokens, 'paths'));
      const domains = splitCsv(readOpt(tokens, 'domains') || readOpt(rawTokens, 'domains'));

      const issued = agentIdentityStore.issueIdentity({
        label,
        ttlMinutes: ttlRaw ? Number(ttlRaw) : 60,
        maxRiskTier: tierRaw !== undefined ? Number(tierRaw) : 2,
        allowedSkills: skills,
        allowedPaths: paths,
        allowedDomains: domains,
      });
      const id = issued.identity;
      return {
        output: [
          `🆔 Issued Agent Identity: ${id.identityId} (${id.label})`,
          `• Token (shown once): ${issued.token}`,
          `• Prefix: ${id.tokenPrefix}... | Max Risk Tier: ${id.maxRiskTier} | Expires: ${id.expiresAt}`,
          `• Skills: ${id.allowedSkills ? id.allowedSkills.join(', ') : '*'}`,
          `• Paths: ${id.allowedPaths ? id.allowedPaths.join(', ') : '(workspace policy)'}`,
          `• Domains: ${id.allowedDomains ? id.allowedDomains.join(', ') : '(egress policy)'}`,
          `Use '/identity bind ${id.identityId}' to scope the current session.`,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'list') {
      const includeRevoked = tokens.includes('--all') || rawTokens.includes('--all');
      const list = agentIdentityStore.listIdentities(includeRevoked);
      const boundId = (session?.context as any)?.agentIdentityId || null;
      if (list.length === 0) {
        return {
          output: 'No Agent Identities issued yet. Use `/identity issue --label <name> --ttl 60 --max-tier 2`.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = ['=== 🆔 Agent Identities ==='];
      for (const id of list) {
        const expired = Date.parse(id.expiresAt) <= Date.now();
        const state = id.revokedAt ? 'REVOKED' : expired ? 'EXPIRED' : 'ACTIVE';
        const marker = boundId === id.identityId ? ' [BOUND]' : '';
        lines.push(
          `• ${id.identityId}${marker} (${id.label}) — ${state} | tier<=${id.maxRiskTier} | prefix=${id.tokenPrefix} | exp=${id.expiresAt}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'bind') {
      const identityId = String(tokens[1] || '').trim();
      if (!identityId) {
        return { output: 'Usage: /identity bind <identityId>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const id = agentIdentityStore.getIdentity(identityId);
      if (!id) {
        return { output: `❌ Agent Identity '${identityId}' not found.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (id.revokedAt) {
        return { output: `❌ Agent Identity '${identityId}' is revoked.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (Date.parse(id.expiresAt) <= Date.now()) {
        return { output: `❌ Agent Identity '${identityId}' is expired.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (session) {
        if (!session.context) session.context = {} as any;
        (session.context as any).agentIdentityId = id.identityId;
      }
      return {
        output: `✅ Session bound to Agent Identity '${id.identityId}' (${id.label}, maxTier=${id.maxRiskTier}).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'unbind') {
      const prev = (session?.context as any)?.agentIdentityId || null;
      if (session?.context) {
        delete (session.context as any).agentIdentityId;
      }
      return {
        output: prev ? `✅ Unbound Agent Identity '${prev}' from session.` : 'ℹ️ No Agent Identity was bound to this session.',
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'revoke') {
      const identityId = String(tokens[1] || '').trim();
      if (!identityId) {
        return { output: 'Usage: /identity revoke <identityId> [--reason <text>]', stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = readOpt(tokens, 'reason') || readOpt(rawTokens, 'reason') || 'revoked_by_owner';
      const ok = agentIdentityStore.revokeIdentity(identityId, reason);
      if (!ok) {
        return { output: `❌ Could not revoke '${identityId}' (not found or already revoked).`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if ((session?.context as any)?.agentIdentityId === identityId) {
        delete (session!.context as any).agentIdentityId;
      }
      return {
        output: `🛑 Revoked Agent Identity '${identityId}' (${reason}). Owner account remains unaffected.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: 'Usage: /identity [issue --label <name> [--ttl <min>] [--max-tier <0-4>] [--skills a,b] [--paths p1,p2] [--domains d1,d2] | list [--all] | bind <id> | unbind | revoke <id> [--reason <text>]]',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default identityHandler;
