import { AsyncLocalStorage } from 'node:async_hooks';
import logger from '../../infra/log/index.js';

const ownerContext = new AsyncLocalStorage<string>();
let tail: Promise<void> = Promise.resolve();
export const currentDesktopOwner = (): string => ownerContext.getStore() || 'direct';
const desktopTools = new Set(['captureScreenAsync','inspectDesktopAsync','mouseMoveAsync','mouseClickAsync','clickElementAsync','mouseDragAsync','mouseScrollAsync','typeKeysAsync','sendHotkeyAsync','focusWindowAsync','openAppAsync','getActiveWindowAsync','listWindowsAsync']);
export const isDesktopTool = (name: string): boolean => desktopTools.has(name);

export async function runDesktopOperation<T>(owner: string, operation: string, fn: () => Promise<T>): Promise<T> {
  if (ownerContext.getStore()) return fn();
  const predecessor = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => { release = resolve; });
  await predecessor;
  try {
    const result = await ownerContext.run(owner, fn);
    const r = result as any;
    const code = typeof r?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(r.code) ? r.code : undefined;
    // Fixed operation/outcome fields only: never persist text, window titles, coordinates, image or session IDs.
    logger.runWithContext({sessionId: undefined}, () => {
      const metadata = { operation, success: r?.success === true, blocked: r?.blocked === true, code, observed: r?.verification?.outcome || undefined };
      if (!metadata.success) logger.warn('DesktopOperation', metadata, 'DESKTOP');
      else if (operation !== 'frame') logger.info('DesktopOperation', metadata, 'DESKTOP');
    });
    return result;
  } catch (error) {
    logger.runWithContext({sessionId: undefined}, () => logger.warn('DesktopOperation', { operation, success: false, code: 'DESKTOP_OPERATION_FAILED' }, 'DESKTOP'));
    throw error;
  } finally { release(); }
}
