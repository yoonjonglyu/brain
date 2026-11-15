// src/modules/tasks/delivery.ts
// Multi-channel Task Result & HITL Delivery Service (Telegram, Webhook, Local)

import config from '../../infra/config';
import logger from '../../infra/log';
import type { AssistantTask } from './types';

/**
 * 텔레그램 및 알림 채널 표준 규격 HITL 승인 요청 메시지 포맷팅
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

/**
 * 멀티채널 브리핑 및 결과 디스패치 (Telegram, Webhook, Local)
 */
export async function dispatchDelivery(
  target: string,
  task: AssistantTask,
  resultText: string
): Promise<boolean> {
  logger.info(`[Delivery] Dispatching delivery to '${target}' for task [${task.id}]`);
  try {
    let cleanSummary = typeof resultText === 'string' ? resultText : JSON.stringify(resultText, null, 2);
    // XML 태그 정제 (<agent_response><final_response> 등)
    cleanSummary = cleanSummary
      .replace(/<agent_response>[\s\S]*?<final_response>([\s\S]*?)<\/final_response>[\s\S]*?<\/agent_response>/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim();

    // 이미 알림 접두사가 붙어있는 경우 중복 헤더 방지
    let deliveryMessage = cleanSummary;
    const hasPrefix =
      cleanSummary.startsWith('📋') ||
      cleanSummary.startsWith('🚨') ||
      cleanSummary.startsWith('⚠️') ||
      cleanSummary.startsWith('ℹ️') ||
      cleanSummary.startsWith('⏸️');

    if (!hasPrefix) {
      deliveryMessage = `📋 [비서 업무 보고: ${task.title}]\n\n${cleanSummary}`;
    }

    if (
      (process.env.NODE_ENV === 'test' && process.env.BRAIN_ALLOW_TEST_DELIVERY !== '1') ||
      target === 'telegram:test_chat' ||
      target === 'telegram:mock' ||
      target === 'slack:mock' ||
      target === 'discord:mock'
    ) {
      logger.info(`[Delivery] [Test Mode] Simulated delivery to '${target}' for task [${task.id}]`);
      return true;
    }

    if (target.startsWith('telegram')) {
      let chatId: string | undefined;
      if (target.includes(':')) {
        chatId = target.split(':')[1].trim();
      } else {
        chatId = config.get('gateway.telegram.chatId');
      }

      const botToken = config.get('gateway.telegram.botToken');
      if (botToken && chatId) {
        const TelegramProvider =
          require('../../gateway/providers/telegram').default ||
          require('../../gateway/providers/telegram');
        const provider = new TelegramProvider({ botToken, chatId });

        if (task.metadata?.interrupted && task.metadata?.interruptId) {
          await provider.sendHitlKeyboard(task.metadata.interruptId, deliveryMessage, chatId);
        } else {
          await provider.sendMessage(deliveryMessage, { chat_id: chatId });
        }
        logger.info(`[Delivery] Delivered report to Telegram chat ${chatId}`);
        return true;
      } else {
        logger.info(`[Delivery] Telegram delivery configured (${chatId || 'no chatId'}) but bot token missing; logged locally.`);
        return false;
      }
    }

    if (target.startsWith('slack')) {
      const channelId = target.includes(':')
        ? target.split(':').slice(1).join(':').trim()
        : config.get('gateway.slack.channelId');
      const botToken = config.get('gateway.slack.botToken');

      if (botToken && channelId) {
        const SlackProvider =
          require('../../gateway/providers/slack').default ||
          require('../../gateway/providers/slack');
        const provider = new SlackProvider({ botToken, channelId });

        if (task.metadata?.interrupted && task.metadata?.interruptId) {
          await provider.sendHitlKeyboard(task.metadata.interruptId, deliveryMessage, channelId);
        } else {
          await provider.sendMessage(deliveryMessage, { channel: channelId });
        }
        logger.info(`[Delivery] Delivered report to Slack channel ${channelId}`);
        return true;
      } else {
        logger.info(`[Delivery] Slack delivery configured (${channelId || 'no channelId'}) but bot token missing; logged locally.`);
        return false;
      }
    }

    if (target.startsWith('discord')) {
      const channelId = target.includes(':')
        ? target.split(':').slice(1).join(':').trim()
        : config.get('gateway.discord.channelId');
      const botToken = config.get('gateway.discord.botToken');

      if (botToken && channelId) {
        const DiscordProvider =
          require('../../gateway/providers/discord').default ||
          require('../../gateway/providers/discord');
        const provider = new DiscordProvider({ botToken, channelId });

        if (task.metadata?.interrupted && task.metadata?.interruptId) {
          await provider.sendHitlKeyboard(task.metadata.interruptId, deliveryMessage, channelId);
        } else {
          await provider.sendMessage(deliveryMessage, { channel_id: channelId });
        }
        logger.info(`[Delivery] Delivered report to Discord channel ${channelId}`);
        return true;
      } else {
        logger.info(`[Delivery] Discord delivery configured (${channelId || 'no channelId'}) but bot token missing; logged locally.`);
        return false;
      }
    }

    if (target.startsWith('webhook:')) {
      const url = target.substring('webhook:'.length).trim();
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: task.id,
          title: task.title,
          status: task.status,
          result: resultText,
          timestamp: new Date().toISOString(),
        }),
      });
      logger.info(`[Delivery] Delivered report to Webhook ${url}`);
      return true;
    }
  } catch (err: any) {
    logger.warn(`[Delivery] Delivery failed for target '${target}': ${err.message}`);
  }
  return false;
}

