// src/core/middleware/index.ts

import { defaultToolPipeline, ToolPipeline } from './pipeline';
import { redirectMiddleware } from './redirect-middleware';
import { normalizeMiddleware } from './normalize-middleware';
import { checkpointMiddleware } from './checkpoint-middleware';

defaultToolPipeline.use(redirectMiddleware);
defaultToolPipeline.use(normalizeMiddleware);
defaultToolPipeline.use(checkpointMiddleware);

export { ToolPipeline, defaultToolPipeline, redirectMiddleware, normalizeMiddleware, checkpointMiddleware };
export default defaultToolPipeline;

