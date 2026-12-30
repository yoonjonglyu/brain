// src/modules/tasks/delivery.ts
// Multi-channel Task Result & HITL Delivery Service (Telegram, Webhook, Local)

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';

function redactDeliveryTarget(raw: string): string {
  const str = String(raw || '').trim();
  if (!str) return '[empty]';
  const prefixMatch = str.match(/^([a-z0-9_-]+):(.*)$/i);
  const prefix = prefixMatch ? prefixMatch[1].toLowerCase() : '';
  const rest = prefixMatch ? prefixMatch[2].trim() : str;
  if (prefix === 'webhook' || /^https?:\/\//i.test(str)) {
    try {
      const u = new URL(prefix === 'webhook' ? rest : str);
      return `${prefix ? `${prefix}:` : ''}${u.protocol}//${u.host}/[redacted]`;
    } catch {
      return `${prefix ? `${prefix}:` : ''}[redacted-url]`;
    }
  }
  return prefix ? `${prefix}:[redacted]` : '[redacted]';
}
import { assertSafePublicUrl } from '../../guards/ssrf-guard.js';
import type { AssistantTask } from './types.js';

export type DeliveryProviderLoader = (platform: 'telegram' | 'slack' | 'discord') => Promise<any>;

let customDeliveryProviderLoader: DeliveryProviderLoader | null = null;

export function registerDeliveryProviderLoader(loader: DeliveryProviderLoader | null): void {
  customDeliveryProviderLoader = loader;
}

async function loadGatewayProviderCtor(platform: 'telegram' | 'slack' | 'discord'): Promise<any> {
  if (customDeliveryProviderLoader) {
    return customDeliveryProviderLoader(platform);
  }
  const candidates = [
    path.resolve(PATHS.packageRoot, `../../apps/gateway/dist/providers/${platform}.js`),
    path.resolve(PATHS.packageRoot, `dist/bundled-apps/gateway/dist/providers/${platform}.js`),
    path.resolve(PATHS.packageRoot, `../../apps/gateway/src/providers/${platform}.ts`),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(`@ryuis-brain/gateway provider '${platform}' not found. Run \`pnpm --filter @ryuis-brain/gateway run build\`.`);
  }
  if (found.endsWith('.ts')) {
    const { register } = await import('tsx/esm/api');
    register();
  }
  const mod: any = await import(pathToFileURL(found).href);
  return mod.default || mod;
}

/**
 * Formats a standard HITL approval request message for Telegram and notification channels
 */
export function formatHitlRequestMessage(
  taskTitle: string,
  interruptId: string,
  interruptPayload?: any
): string {
  const toolCall = interruptPayload?.toolCall || {};
  const skill = toolCall.skill || 'system';
  const skillName = toolCall.skillName || 'execute';
  const args = toolCall.args || {};
  const assessment = interruptPayload?.securityAssessment || {};

  let targetDetails = '';
  if (args.command) {
    targetDetails = `💻 Command:\n   ▶ \`${args.command}\``;
  } else if (args.filePath || args.dirPath) {
    targetDetails = `📁 Target Path:\n   ▶ \`${args.filePath || args.dirPath}\``;
  } else if (Object.keys(args).length > 0) {
    targetDetails = `⚙️ Arguments:\n   \`${JSON.stringify(args)}\``;
  }

  const shortId = interruptId ? interruptId.slice(0, 8) : 'N/A';
  const riskNote = assessment.potentialRisk || 'Potential data modification or risky command execution.';

  return (
    `🚨 [Human-In-The-Loop Approval Required (HITL)]\n\n` +
    `• Task / Objective: "${taskTitle}"\n` +
    `• Requested Tool: ${skill}.${skillName} (Risk Tier: Tier 4)\n` +
    (targetDetails ? `${targetDetails}\n` : '') +
    `• Security Assessment: ${riskNote}\n` +
    `• Interrupt ID: \`${shortId}\`\n\n` +
    `Do you approve executing this action? Please tap Approve or Reject below.`
  );
}

export interface DeliveryAttachment {
  type: 'photo' | 'document' | string;
  filePath?: string;
  base64?: string;
  mimeType?: string;
  filename?: string;
  caption?: string;
}

const TRANSIENT_NETWORK_ERR_RE = /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UND_ERR_|network/i;

/**
 * Retries transient network errors (e.g., immediately after OS wake-from-sleep) without delaying tests or non-transient 4xx errors.
 */
async function sendWithTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  if (isTestEnvironment()) {
    return fn();
  }
  const backoffsMs = [2000, 4000];
  let lastErr: any;
  for (let attempt = 0; attempt <= backoffsMs.length; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const errText = `${err?.code || ''} ${err?.message || err}`;
      if (attempt < backoffsMs.length && TRANSIENT_NETWORK_ERR_RE.test(errText)) {
        const delay = backoffsMs[attempt];
        logger.warn(`[Delivery] Transient network error (${err?.message || err}); retrying in ${delay}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/**
 * Multi-channel briefing and result dispatch (Telegram, Webhook, Local)
 */
export async function dispatchDelivery(
  target: string,
  task: AssistantTask,
  resultText: string,
  attachments?: DeliveryAttachment[]
): Promise<boolean> {
  logger.info(`[Delivery] Dispatching delivery to '${target}' for task [${task.id}]`);
  try {
    let cleanSummary = typeof resultText === 'string' ? resultText : JSON.stringify(resultText, null, 2);
    // Strip XML tags (e.g., <agent_response><final_response>)
    cleanSummary = cleanSummary
      .replace(/<agent_response>[\s\S]*?<final_response>([\s\S]*?)<\/final_response>[\s\S]*?<\/agent_response>/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim();

    // Avoid duplicate header if a notification prefix is already present
    let deliveryMessage = cleanSummary;
    const hasPrefix =
      cleanSummary.startsWith('📋') ||
      cleanSummary.startsWith('🚨') ||
      cleanSummary.startsWith('⚠️') ||
      cleanSummary.startsWith('ℹ️') ||
      cleanSummary.startsWith('⏸️');

    if (!hasPrefix) {
      deliveryMessage = `📋 [Assistant Report: ${task.title}]\n\n${cleanSummary}`;
    }

    if (
      (isTestEnvironment() && process.env.BRAIN_ALLOW_TEST_DELIVERY !== '1') ||
      (isTestEnvironment() &&
        (target === 'telegram:test_chat' ||
          target === 'telegram:mock' ||
          target === 'slack:mock' ||
          target === 'discord:mock'))
    ) {
      logger.info(`[Delivery] [Test Mode] Simulated delivery to '${target}' for task [${task.id}]`);
      return true;
    }

    if (target === 'local') {
      logger.info(`[Delivery] Local-only task [${task.id}] completed (no remote push).`);
      return true;
    }

    const gatewaySpecs: Array<{
      prefix: 'telegram' | 'slack' | 'discord';
      tokenConfigPath: string;
      defaultTargetConfigPath: string;
      targetOptionKey: string;
      label: string;
    }> = [
      {
        prefix: 'telegram',
        tokenConfigPath: 'gateway.telegram.botToken',
        defaultTargetConfigPath: 'gateway.telegram.chatId',
        targetOptionKey: 'chat_id',
        label: 'Telegram chat',
      },
      {
        prefix: 'slack',
        tokenConfigPath: 'gateway.slack.botToken',
        defaultTargetConfigPath: 'gateway.slack.channelId',
        targetOptionKey: 'channel',
        label: 'Slack channel',
      },
      {
        prefix: 'discord',
        tokenConfigPath: 'gateway.discord.botToken',
        defaultTargetConfigPath: 'gateway.discord.channelId',
        targetOptionKey: 'channel_id',
        label: 'Discord channel',
      },
    ];

    for (const spec of gatewaySpecs) {
      if (!target.startsWith(spec.prefix)) continue;
      const targetId = target.includes(':')
        ? target.split(':').slice(1).join(':').trim()
        : config.get(spec.defaultTargetConfigPath);
      const botToken = config.get(spec.tokenConfigPath);

      if (botToken && targetId) {
        const ProviderCtor = await loadGatewayProviderCtor(spec.prefix);
        const provider = new ProviderCtor({ botToken, [spec.targetOptionKey === 'chat_id' ? 'chatId' : 'channelId']: targetId });

        if (task.metadata?.interrupted && task.metadata?.interruptId) {
          await sendWithTransientRetry(() =>
            provider.sendHitlKeyboard(task.metadata.interruptId, deliveryMessage, targetId)
          );
        } else {
          await sendWithTransientRetry(() =>
            provider.sendMessage(deliveryMessage, { [spec.targetOptionKey]: targetId })
          );
          if (Array.isArray(attachments) && typeof provider.sendPhoto === 'function') {
            for (const att of attachments) {
              if (att?.type === 'photo' && (att.base64 || att.filePath)) {
                await provider.sendPhoto(
                  att.base64
                    ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename }
                    : att.filePath,
                  att.caption || '',
                  { [spec.targetOptionKey]: targetId }
                ).catch((photoErr: any) => {
                  logger.warn(`[Delivery] Photo attachment failed for ${spec.prefix}:${targetId}: ${photoErr.message}`);
                });
              }
            }
          }
        }
        logger.info(`[Delivery] Delivered report to ${spec.label} ${targetId}`);
        return true;
      }

      logger.info(`[Delivery] ${spec.prefix} delivery configured (${targetId || 'no targetId'}) but bot token missing; logged locally.`);
      return false;
    }

    if (target.startsWith('webhook:')) {
      const url = target.substring('webhook:'.length).trim();
      await assertSafePublicUrl(url);
      const webhookTimeoutMs = config.get('delivery.webhookTimeoutMs', 10000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({
          taskId: task.id,
          title: task.title,
          status: task.status,
          result: resultText,
          timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(webhookTimeoutMs),
      });
      if (!res.ok) {
        logger.warn(`[Delivery] Webhook HTTP ${res.status} (${res.statusText}) for ${redactDeliveryTarget(url)}`);
        return false;
      }
      logger.info(`[Delivery] Delivered report to Webhook ${redactDeliveryTarget(url)}`);
      return true;
    }
  } catch (err: any) {
    logger.warn(`[Delivery] Delivery failed for target '${redactDeliveryTarget(target)}': ${scrubSecretsFromText(String(err?.message || err))}`);
  }
  return false;
}
