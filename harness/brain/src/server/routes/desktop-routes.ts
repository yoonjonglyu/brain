// src/server/routes/desktop-routes.ts
// App-Agnostic Remote Desktop Control REST API (/v1/desktop/*)

import http from 'http';
import url from 'url';
import { desktopDriver, computerUseGuard, remoteTunnel } from '../../modules/desktop/index.js';
import { runDesktopOperation } from '../../modules/desktop/operation-context.js';
import config from '../../infra/config/index.js';
import { DEFAULT_SERVER_PORT } from '../../infra/defaults.js';
import pathGuard from '../../guards/path-guard.js';
import { hostResourceCollector } from '../../infra/telemetry/index.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleDesktopRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery,
  boundPort?: number
): Promise<boolean> {
  if (!pathname.startsWith('/v1/desktop')) {
    return false;
  }

  // GET /v1/desktop/status
  if (pathname === '/v1/desktop/status' && method === 'GET') {
    const forceProbe = parsedUrl.query?.probe === 'true' || parsedUrl.query?.probe === '1';
    const serverPort =
      Number(parsedUrl.query?.port) ||
      (typeof boundPort === 'number' && boundPort > 0 ? boundPort : 0) ||
      Number(process.env.PORT) ||
      Number(config.get('server.port', DEFAULT_SERVER_PORT)) ||
      DEFAULT_SERVER_PORT;
    const [screen, activeWindow, remoteAccess] = await Promise.all([
      desktopDriver.getScreenInfo().catch(() => null),
      desktopDriver.getActiveWindow().catch(() => null),
      remoteTunnel.inspect(serverPort, forceProbe).catch(() => null),
    ]);
    const policy = computerUseGuard.getPolicy();
    sendJson(res, 200, {
      success: true,
      platform: process.platform,
      killSwitchEngaged: policy.killSwitchEngaged,
      policy,
      screen,
      activeWindow,
      remoteAccess,
      resources: hostResourceCollector.getCachedSnapshot({ workspaceRoot: pathGuard.getWorkspaceRoot() }),
    });
    return true;
  }

  // GET /v1/desktop/resources
  if (pathname === '/v1/desktop/resources' && method === 'GET') {
    const fresh = parsedUrl.query?.fresh === '1' || parsedUrl.query?.fresh === 'true';
    const resources = await hostResourceCollector.collect({
      force: fresh,
      includeSlow: true,
      workspaceRoot: pathGuard.getWorkspaceRoot(),
      sampleWindowMs: fresh ? 100 : 0,
    });
    sendJson(res, 200, {
      success: true,
      resources,
    });
    return true;
  }

  // GET /v1/desktop/windows
  if (pathname === '/v1/desktop/windows' && method === 'GET') {
    const filter = typeof parsedUrl.query?.filter === 'string' ? parsedUrl.query.filter : '';
    const windows = await desktopDriver.listWindows(filter);
    sendJson(res, 200, {
      success: true,
      count: windows.length,
      windows,
    });
    return true;
  }

  // GET /v1/desktop/frame
  if (pathname === '/v1/desktop/frame' && method === 'GET') {
    const q = parsedUrl.query || {};
    const format = q.format === 'png' ? 'png' : 'jpeg';
    const quality = Number(q.quality) || undefined;
    const maxWidth = Number(q.width || q.maxWidth) || undefined;
    const drawGrid = q.grid === '1' || q.grid === 'true';
    const drawSoM = q.som === '1' || q.som === 'true';
    const windowQuery = typeof q.window === 'string' && q.window.trim() ? q.window.trim() : undefined;
    const hwnd = typeof q.hwnd === 'string' && q.hwnd.trim() ? q.hwnd.trim() : undefined;
    const wantsJson = q.encoding === 'json';

    const cap = await runDesktopOperation('web-cockpit', 'frame', () => desktopDriver.capture({
      format,
      quality,
      maxWidth,
      drawGrid,
      drawSoM,
      includeUiTree: drawSoM,
      includeBase64: true,
      windowQuery,
      hwnd,
    }));

    if (!cap.success) {
      sendJson(res, 403, {
        success: false,
        error: cap.error || 'Frame capture blocked.',
        activeWindow: cap.activeWindow || null,
      });
      return true;
    }

    if (wantsJson) {
      sendJson(res, 200, {
        success: true,
        format: cap.format,
        mimeType: cap.mimeType,
        width: cap.width,
        height: cap.height,
        originalWidth: cap.originalWidth,
        originalHeight: cap.originalHeight,
        screen: cap.screen,
        activeWindow: cap.activeWindow || null,
        uiElements: cap.uiElements || [],
        observationId: cap.observationId,
        base64: cap.base64 || '',
      });
      return true;
    }

    const buf = Buffer.from(cap.base64 || '', 'base64');
    res.writeHead(200, {
      'Content-Type': cap.mimeType,
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Desktop-Width': String(cap.width),
      'X-Desktop-Height': String(cap.height),
      'X-Desktop-Observation-Id': cap.observationId || '',
      'X-Desktop-Active-Window': encodeURIComponent(cap.activeWindow?.title || ''),
    });
    res.end(buf);
    return true;
  }

  // POST /v1/desktop/focus
  if (pathname === '/v1/desktop/focus' && method === 'POST') {
    const body = await parseJsonBody(req);
    const target = typeof body?.target === 'string' ? body.target.trim() : '';
    if (!target) {
      sendJson(res, 400, { success: false, error: 'Missing required "target" string.' });
      return true;
    }
    const result = await runDesktopOperation('web-cockpit', 'focus', () => desktopDriver.focusWindow(target));
    const status = result.blocked ? 403 : result.success ? 200 : 404;
    sendJson(res, status, result);
    return true;
  }

  // POST /v1/desktop/input
  if (pathname === '/v1/desktop/input' && method === 'POST') {
    const body = await parseJsonBody(req);
    const action = String(body?.action || '').toLowerCase().trim();
    const space = body?.space === 'physical' ? 'physical' : 'normalized';
    const verifyChange = Boolean(body?.verifyChange);
    const execAction = async () => {
      if (typeof body?.observationId === 'string' && !['type', 'hotkey'].includes(action)) {
        const stale = desktopDriver.checkObservationId(body.observationId);
        if (stale) return stale;
      }
      switch (action) {
        case 'move':
          return desktopDriver.move(Number(body.x || 0), Number(body.y || 0), space);
        case 'click':
          return desktopDriver.click(
            Number(body.x || 0),
            Number(body.y || 0),
            body.button === 'right' ? 'right' : body.button === 'middle' ? 'middle' : 'left',
            Boolean(body.doubleClick),
            space
          );
        case 'dblclick':
          return desktopDriver.click(Number(body.x || 0), Number(body.y || 0), 'left', true, space);
        case 'rclick':
          return desktopDriver.click(Number(body.x || 0), Number(body.y || 0), 'right', false, space);
        case 'drag':
          return desktopDriver.drag(
            Number(body.fromX || 0),
            Number(body.fromY || 0),
            Number(body.toX || 0),
            Number(body.toY || 0),
            body.button === 'right' ? 'right' : body.button === 'middle' ? 'middle' : 'left',
            space
          );
        case 'scroll':
          return desktopDriver.scroll(
            Number(body.x ?? 500),
            Number(body.y ?? 500),
            Number(body.deltaY ?? -120),
            Number(body.deltaX ?? 0),
            space
          );
        case 'type':
          return desktopDriver.typeText(String(body.text ?? ''));
        case 'hotkey':
          return desktopDriver.sendHotkey(String(body.keys || body.hotkey || ''), Boolean(body.allowRisky));
        case 'clickelement':
        case 'click_element':
          return desktopDriver.clickElement(
            Number(body.markId),
            body.button === 'right' ? 'right' : body.button === 'middle' ? 'middle' : 'left',
            Boolean(body.doubleClick),
            typeof body.expectedName === 'string' ? body.expectedName : undefined,
            typeof body.observationId === 'string' ? body.observationId : undefined
          );
        default:
          return null;
      }
    };

    const result = await runDesktopOperation('web-cockpit', 'input', async () => verifyChange
      ? await desktopDriver.executeVerifiedAction(
          async () => (await execAction()) || { success: false, unsupported: true },
          {
            settleMs: Number(body?.settleMs ?? 250),
            includeAfterFrame: Boolean(body?.includeAfterFrame),
          }
        )
      : await execAction());

    if (result === null || (result as any)?.unsupported) {
      sendJson(res, 400, {
        success: false,
        error: `Unsupported desktop input action "${action}". Allowed: move, click, dblclick, rclick, drag, scroll, type, hotkey, clickElement.`,
      });
      return true;
    }

    const status = result?.blocked ? 403 : result?.success ? 200 : 400;
    sendJson(res, status, result);
    return true;
  }

  // GET /v1/desktop/policy
  if (pathname === '/v1/desktop/policy' && method === 'GET') {
    sendJson(res, 200, { success: true, policy: computerUseGuard.getPolicy() });
    return true;
  }

  // PATCH /v1/desktop/policy
  if (pathname === '/v1/desktop/policy' && method === 'PATCH') {
    const body = await parseJsonBody(req);
    const updated = computerUseGuard.setPolicy(body || {});
    sendJson(res, 200, { success: true, policy: updated });
    return true;
  }

  // POST /v1/desktop/stop
  if (pathname === '/v1/desktop/stop' && method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const policy = computerUseGuard.engageKillSwitch(body?.reason || 'Stopped from Remote Desktop UI');
    sendJson(res, 200, { success: true, policy });
    return true;
  }

  // POST /v1/desktop/resume
  if (pathname === '/v1/desktop/resume' && method === 'POST') {
    const policy = computerUseGuard.resumeKillSwitch();
    sendJson(res, 200, { success: true, policy });
    return true;
  }

  return false;
}
