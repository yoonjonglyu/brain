// src/core/memory/agent-chronicle.ts
// Backward-compatibility bridge (Canonical module: src/modules/chronicle/agent-chronicle)

export * from '../../modules/chronicle/agent-chronicle';
import { agentChronicle, AgentChronicleManager } from '../../modules/chronicle/agent-chronicle';

export { agentChronicle, AgentChronicleManager };
export default agentChronicle;

module.exports = {
  agentChronicle,
  AgentChronicleManager,
  default: agentChronicle,
};
