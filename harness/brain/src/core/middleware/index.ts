// src/core/middleware/index.ts

import { defaultToolPipeline, ToolPipeline } from './pipeline.js';
import { redirectMiddleware } from './redirect-middleware.js';
import { normalizeMiddleware } from './normalize-middleware.js';
import { checkpointMiddleware } from './checkpoint-middleware.js';

defaultToolPipeline.use(redirectMiddleware);
defaultToolPipeline.use(normalizeMiddleware);
defaultToolPipeline.use(checkpointMiddleware);

export { ToolPipeline, defaultToolPipeline, redirectMiddleware, normalizeMiddleware, checkpointMiddleware };
export default defaultToolPipeline;
