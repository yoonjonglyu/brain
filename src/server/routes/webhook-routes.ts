// src/server/routes/webhook-routes.ts
// Inbound Webhook Trigger & Management REST API (/v1/hooks/:id)

import http from 'http';
import url from 'url';
import assistant from '../../modules/tasks';
import webhookStore, { verifyWebhookSignature } from '../../modules/webhooks/webhook-store';
import auditLogger from '../../infra/audit-logger';
import { sendJson, parseJsonBody } from '../middleware/http-utils';

function readRawBody(req: http.IncomingMessage, maxBytes: number = 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Webhook payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export async function handlePublicWebhookTrigger(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string
): Promise<boolean> {
  const triggerMatch = pathname.match(/^\/v1\/hooks\/([^/]+)$/);
  if (!triggerMatch || method !== 'POST') return false;

  const hookId = decodeURIComponent(triggerMatch[1]);
  const hook = webhookStore.getWebhook(hookId);
  if (!hook || !hook.enabled) {
    sendJson(res, 404, { success: false, error: `Webhook not found or disabled: ${hookId}` });
    return true;
  }

  const rawBody = await readRawBody(req);
  if (!verifyWebhookSignature(hook.secret, rawBody, req.headers)) {
    auditLogger.log({
      platform: 'webhook',
      actionType: 'webhook',
      actionName: hookId,
      decision: 'deny',
      detail: 'Invalid HMAC/secret signature',
    });
    sendJson(res, 401, { success: false, error: 'Invalid webhook signature or secret' });
    return true;
  }

  let payloadText = rawBody;
  try {
    const parsed = JSON.parse(rawBody);
    payloadText = JSON.stringify(parsed, null, 2).slice(0, 8000);
  } catch {}

  const renderedPrompt = hook.promptTemplate.replace(/\{\{\s*payload\s*\}\}/gi, payloadText);
  const task = assistant.enqueueTask({
    title: `[Webhook] ${hook.name}`,
    prompt: renderedPrompt,
    profileId: 'developer',
    priority: 'high',
    delivery: hook.targetChannelId
      ? { platform: hook.targetPlatform, targetId: hook.targetChannelId }
      : undefined,
  } as any);

  auditLogger.log({
    platform: 'webhook',
    sessionId: `assistant-${task.id}`,
    actionType: 'webhook',
    actionName: hookId,
    decision: 'allow',
    detail: `Enqueued task ${task.id}`,
  });

  sendJson(res, 202, {
    success: true,
    hookId,
    taskId: task.id,
    status: task.status,
  });
  return true;
}

export async function handleWebhookAdminRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (pathname === '/v1/hooks' && method === 'GET') {
    const list = webhookStore.listWebhooks().map((w) => ({
      ...w,
      secret: w.secret ? `${w.secret.slice(0, 4)}...` : '',
    }));
    sendJson(res, 200, { success: true, hooks: list });
    return true;
  }

  if (pathname === '/v1/hooks' && method === 'POST') {
    const body = await parseJsonBody(req);
    if (!body?.name || !body?.promptTemplate) {
      sendJson(res, 400, { success: false, error: 'name and promptTemplate are required' });
      return true;
    }
    const created = webhookStore.registerWebhook(body);
    sendJson(res, 201, { success: true, hook: created });
    return true;
  }

  const delMatch = pathname.match(/^\/v1\/hooks\/([^/]+)$/);
  if (delMatch && method === 'DELETE') {
    const deleted = webhookStore.deleteWebhook(decodeURIComponent(delMatch[1]));
    sendJson(res, deleted ? 200 : 404, { success: deleted });
    return true;
  }

  return false;
}
