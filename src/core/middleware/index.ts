// src/core/middleware/index.ts

import { defaultToolPipeline, ToolPipeline } from './pipeline';
import { redirectMiddleware } from './redirect-middleware';
import { normalizeMiddleware } from './normalize-middleware';

defaultToolPipeline.use(redirectMiddleware);
defaultToolPipeline.use(normalizeMiddleware);

export { ToolPipeline, defaultToolPipeline, redirectMiddleware, normalizeMiddleware };
export default defaultToolPipeline;

