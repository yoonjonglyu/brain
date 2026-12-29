// apps/yongyeon/src/company/company-service.js
// Phase 5 Company Operations Layer orchestrator composing permissions/audit, task queue, and skills/handovers.

import {
  PERMISSION_TIERS,
  DEFAULT_PERMISSION_TIER,
  TASK_KINDS,
  TASK_STATUSES,
  AUDIT_PHASES,
  PROVENANCE_VALUES,
  normalizeBotId,
  requiredTierForKind,
} from './constants.js';
import { createPermissionsAudit } from './permissions-audit.js';
import { createTaskQueue } from './task-queue.js';
import { createSkillsHandovers } from './skills-handovers.js';

export {
  PERMISSION_TIERS,
  DEFAULT_PERMISSION_TIER,
  TASK_KINDS,
  TASK_STATUSES,
  AUDIT_PHASES,
  PROVENANCE_VALUES,
  requiredTierForKind,
};

export function createCompanyService({ store, now = () => new Date() } = {}) {
  if (!store) throw new Error('createCompanyService requires a SqliteWorldStore instance');

  const nowIso = () => now().toISOString();
  const permissionsAudit = createPermissionsAudit({ store, now, nowIso });
  const taskQueue = createTaskQueue({ store, nowIso, permissionsAudit });
  const skillsHandovers = createSkillsHandovers({ store, nowIso, permissionsAudit, taskQueue });

  function getSnapshot({ botIds = [], botId = null, limit = 40 } = {}) {
    const permissions = store.listBotPermissions();
    const permissionsByBot = {};
    for (const p of permissions) {
      permissionsByBot[p.botId] = p;
    }
    for (const rawId of botIds) {
      try {
        const id = normalizeBotId(rawId);
        if (!permissionsByBot[id]) {
          permissionsByBot[id] = {
            botId: id,
            tier: DEFAULT_PERMISSION_TIER,
            updatedBy: 'default',
            updatedAt: null,
            note: null,
          };
        }
      } catch {}
    }

    const tasks = store.listCompanyTasks({ botId, limit });
    const auditLog = store.listCompanyAudit({ botId, limit });
    const modelSwitches = store.listModelSwitches({ botId, limit });
    const skills = store.listCompanySkills({ limit });
    const handovers = store.listHandovers({ botId, limit });
    const browserBridges = store.listBrowserBridges();

    const activeHandoversByBot = {};
    for (const h of handovers) {
      if (h.state === 'control_requested' && !activeHandoversByBot[h.botId]) {
        activeHandoversByBot[h.botId] = h;
      }
    }

    const queueSummaryByBot = {};
    for (const id of Object.keys(permissionsByBot)) {
      queueSummaryByBot[id] = {
        queued: 0,
        needsApproval: 0,
        running: 0,
        paused: 0,
        totalActive: 0,
      };
    }
    for (const t of tasks) {
      if (!queueSummaryByBot[t.botId]) {
        queueSummaryByBot[t.botId] = { queued: 0, needsApproval: 0, running: 0, paused: 0, totalActive: 0 };
      }
      const s = queueSummaryByBot[t.botId];
      if (t.status === 'queued') { s.queued += 1; s.totalActive += 1; }
      else if (t.status === 'needs_approval') { s.needsApproval += 1; s.totalActive += 1; }
      else if (t.status === 'running') { s.running += 1; s.totalActive += 1; }
      else if (t.status === 'paused') { s.paused += 1; s.totalActive += 1; }
    }

    return {
      generatedAt: nowIso(),
      defaultTier: DEFAULT_PERMISSION_TIER,
      tiers: PERMISSION_TIERS,
      permissionsByBot,
      queueSummaryByBot,
      tasks,
      auditLog,
      modelSwitches,
      skills,
      handovers,
      activeHandoversByBot,
      browserBridges,
    };
  }

  return {
    ...permissionsAudit,
    ...taskQueue,
    listTasks: (opts) => store.listCompanyTasks(opts),
    listAudit: (opts) => store.listCompanyAudit(opts),
    listModelSwitches: (opts) => store.listModelSwitches(opts),
    ...skillsHandovers,
    getSkill: (id) => store.getCompanySkill(id),
    listSkills: (opts) => store.listCompanySkills(opts),
    listHandovers: (opts) => store.listHandovers(opts),
    listBrowserBridges: () => store.listBrowserBridges(),
    getSnapshot,
  };
}
