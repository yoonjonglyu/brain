// src/commands/identity.ts
// Scoped, short-lived, individually revocable Agent Identity management (/identity)

import { t } from '../infra/i18n/index.js';
import agentIdentityStore from '../infra/agent-identity.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

function readOpt(tokens: string[], name: string): string | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === `--${name}` && tokens[i + 1] && !tokens[i + 1].startsWith('--')) {
      return tokens[i + 1];
    }
    if (tok.startsWith(`--${name}=`)) {
      return tok.slice(name.length + 3);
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
  descriptionKo: "권한 범위가 지정된 단기 에이전트 신원 관리",
  aliases: ['id'],
  description: 'Manage scoped short-lived Agent Identities (/identity issue|list|bind|unbind|revoke)',
  category: 'system',
  usage: '[issue|list|bind|unbind|revoke]',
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
          t('cmd.identity.issued', { id: id.identityId, label: id.label }),
          t('cmd.identity.tokenOnce', { token: issued.token }),
          t('cmd.identity.meta', { prefix: id.tokenPrefix, tier: id.maxRiskTier, expires: id.expiresAt }),
          t('cmd.identity.skills', { skills: id.allowedSkills ? id.allowedSkills.join(', ') : '*' }),
          t('cmd.identity.paths', { paths: id.allowedPaths ? id.allowedPaths.join(', ') : t('cmd.identity.pathsDefault') }),
          t('cmd.identity.domains', { domains: id.allowedDomains ? id.allowedDomains.join(', ') : t('cmd.identity.domainsDefault') }),
          t('cmd.identity.bindTip', { id: id.identityId }),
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
          output: t('cmd.identity.empty'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = [t('cmd.identity.listHeader')];
      for (const id of list) {
        const expired = Date.parse(id.expiresAt) <= Date.now();
        const stateKey = id.revokedAt ? 'status.enum.revoked' : expired ? 'status.enum.expired' : 'status.enum.active';
        const marker = boundId === id.identityId ? ' [BOUND]' : '';
        lines.push(
          `• ${id.identityId}${marker} (${id.label}) — ${t(stateKey)} | tier<=${id.maxRiskTier} | prefix=${id.tokenPrefix} | exp=${id.expiresAt}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'bind') {
      const identityId = String(tokens[1] || '').trim();
      if (!identityId) {
        return { output: t('cmd.identity.bindUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const id = agentIdentityStore.getIdentity(identityId);
      if (!id) {
        return { output: t('cmd.identity.notFound', { id: identityId }), stats: { apiCalls: 0, tokens: 0 } };
      }
      if (id.revokedAt) {
        return { output: t('cmd.identity.isRevoked', { id: identityId }), stats: { apiCalls: 0, tokens: 0 } };
      }
      if (Date.parse(id.expiresAt) <= Date.now()) {
        return { output: t('cmd.identity.isExpired', { id: identityId }), stats: { apiCalls: 0, tokens: 0 } };
      }
      if (session) {
        if (!session.context) session.context = {} as any;
        (session.context as any).agentIdentityId = id.identityId;
      }
      return {
        output: t('cmd.identity.bound', { id: id.identityId, label: id.label, tier: id.maxRiskTier }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'unbind') {
      const prev = (session?.context as any)?.agentIdentityId || null;
      if (session?.context) {
        delete (session.context as any).agentIdentityId;
      }
      return {
        output: prev ? t('cmd.identity.unbound', { id: prev }) : t('cmd.identity.noneBound'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'revoke') {
      const identityId = String(tokens[1] || '').trim();
      if (!identityId) {
        return { output: t('cmd.identity.revokeUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = readOpt(tokens, 'reason') || readOpt(rawTokens, 'reason') || 'revoked_by_owner';
      const ok = agentIdentityStore.revokeIdentity(identityId, reason);
      if (!ok) {
        return { output: t('cmd.identity.revokeFail', { id: identityId }), stats: { apiCalls: 0, tokens: 0 } };
      }
      if ((session?.context as any)?.agentIdentityId === identityId) {
        delete (session!.context as any).agentIdentityId;
      }
      return {
        output: t('cmd.identity.revoked', { id: identityId, reason }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: t('cmd.identity.usage'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default identityHandler;
