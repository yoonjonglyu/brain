// src/server/routes/rsi-routes.ts
// RSI (Recursive Self-Improvement) Inspection, Proposal Promotion/Rejection & Update Reconciliation API

import http from 'http';
import url from 'url';
import brainUpdater from '../../infra/updater.js';
import selfBoundaryGuard from '../../guards/rsi-boundary.js';
import rsiProposalEngine from '../../modules/rsi/propose-engine.js';
import rsiPromotionEngine from '../../modules/rsi/promoter.js';
import rsiUpdateReconciler from '../../modules/rsi/update-reconciler.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleRsiRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/rsi')) {
    return false;
  }

  // GET /v1/rsi/status
  if (pathname === '/v1/rsi/status' && method === 'GET') {
    const manifest = selfBoundaryGuard.getManifest();
    const proposals = rsiProposalEngine.listProposals({ limit: 50 });
    const openDiagnoses = rsiProposalEngine.listDiagnoses({ status: 'open', limit: 50 }).length;
    const counts = {
      total: proposals.length,
      pending_review: proposals.filter((p) => p.status === 'pending_review').length,
      promoted: proposals.filter((p) => p.status === 'promoted').length,
      rejected: proposals.filter((p) => p.status === 'rejected').length,
      failed_gate: proposals.filter((p) => p.status === 'failed_gate').length,
      rolled_back: proposals.filter((p) => p.status === 'rolled_back').length,
      superseded: proposals.filter((p) => p.status === 'superseded').length,
      needs_readapt: proposals.filter((p) => p.status === 'needs_readapt').length,
      openDiagnoses,
    };

    sendJson(res, 200, {
      success: true,
      installMode: brainUpdater.detectInstallMode(),
      boundary: {
        version: manifest.version,
        tier0Count: manifest.tier0.immutablePaths.length,
        tier1Count: manifest.tier1.paths.length,
        tier2Count: manifest.tier2.paths.length,
        tier3Count: manifest.tier3.paths.length,
        tier0Rules: manifest.tier0.immutablePaths,
        budgets: manifest.budgets,
      },
      counts,
      proposals,
    });
    return true;
  }

  // POST /v1/rsi/proposals/:id/reject
  const rejectMatch = pathname.match(/^\/v1\/rsi\/proposals\/([^/]+)\/reject$/);
  if (rejectMatch && method === 'POST') {
    const id = decodeURIComponent(rejectMatch[1]);
    const body = await parseJsonBody(req, { requireContentType: false });
    const reason = typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : 'Rejected from Web Dashboard';
    const result = await rsiProposalEngine.rejectProposal(id, reason);
    if (!result.success && result.message.includes('not found')) {
      sendJson(res, 404, { success: false, error: result.message });
      return true;
    }
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // POST /v1/rsi/proposals/:id/promote
  const promoteMatch = pathname.match(/^\/v1\/rsi\/proposals\/([^/]+)\/promote$/);
  if (promoteMatch && method === 'POST') {
    const id = decodeURIComponent(promoteMatch[1]);
    const body = await parseJsonBody(req, { requireContentType: false });
    const result = await rsiPromotionEngine.promoteProposal(id, {
      approvedByHuman: body?.hitlApproved === true,
      skipRuntimeRestart: body?.skipRestart !== false,
    });
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // GET /v1/rsi/diagnoses
  if (pathname === '/v1/rsi/diagnoses' && method === 'GET') {
    const rawStatus = typeof _parsedUrl.query?.status === 'string' ? _parsedUrl.query.status.trim() : '';
    const allowed = new Set(['watching', 'open', 'proposed', 'dismissed']);
    const status = allowed.has(rawStatus) ? (rawStatus as 'watching' | 'open' | 'proposed' | 'dismissed') : undefined;
    const limitRaw = typeof _parsedUrl.query?.limit === 'string' ? parseInt(_parsedUrl.query.limit, 10) : 25;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 25;
    const diagnoses = rsiProposalEngine.listDiagnoses({ status, limit });
    sendJson(res, 200, {
      success: true,
      total: diagnoses.length,
      diagnoses,
    });
    return true;
  }

  // POST /v1/rsi/diagnoses/:id/dismiss
  const dismissMatch = pathname.match(/^\/v1\/rsi\/diagnoses\/([^/]+)\/dismiss$/);
  if (dismissMatch && method === 'POST') {
    const id = decodeURIComponent(dismissMatch[1]);
    const updated = rsiProposalEngine.dismissDiagnosis(id);
    if (!updated) {
      sendJson(res, 404, { success: false, error: `Diagnosis '${id}' not found.` });
      return true;
    }
    sendJson(res, 200, { success: true, diagnosis: updated });
    return true;
  }

  // POST /v1/rsi/reconcile
  if (pathname === '/v1/rsi/reconcile' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    const result = await rsiUpdateReconciler.reconcileWithUpstream({
      upstreamRef: typeof body?.upstreamRef === 'string' && body.upstreamRef.trim() ? body.upstreamRef.trim() : undefined,
      dryRun: body?.apply !== true,
    });
    sendJson(res, 200, { success: result.success, result });
    return true;
  }

  return false;
}
