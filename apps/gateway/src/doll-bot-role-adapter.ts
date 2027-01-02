// apps/gateway/src/doll-bot-role-adapter.ts
// Opt-in Gateway adapter for Dolls R4 single-connection authenticated inbound,
// canonical session routing, live /stop, and `dollcb:` approval callbacks.

import type {
  BotConnectionProvider,
  BotConnectionRegistry,
  BotInboundCoordinator,
  BotInboundTurnResult,
  BotInboundTurnRunner,
  ConnectionHealthSnapshot,
  IncomingRoleEnvelope,
  RegisterConnectionResult,
  RegistryDispatchResult,
  VerifiedApprovalCallback,
  VerifyApprovalCallbackResult,
} from 'ryuis-brain/runtime';

export const DOLL_ROLE_CALLBACK_PREFIX = 'dollcb:';

export function isDollRoleCallbackData(callbackData: string | null | undefined): boolean {
  return typeof callbackData === 'string' && callbackData.startsWith(DOLL_ROLE_CALLBACK_PREFIX);
}

export interface DollBotRoleGatewayAdapterOptions {
  coordinator: BotInboundCoordinator;
  registry?: BotConnectionRegistry;
  runTurn: BotInboundTurnRunner;
  onApprovalDecision?: (verified: VerifiedApprovalCallback) => Promise<void> | void;
  installationId?: string;
  ownerAllowedTools?: readonly string[];
  inboundEnabled?: boolean;
  multiRoleEnabled?: boolean;
}

export class DollBotRoleGatewayAdapter {
  private readonly opts: DollBotRoleGatewayAdapterOptions;

  constructor(opts: DollBotRoleGatewayAdapterOptions) {
    this.opts = opts;
  }

  public registerProvider(provider: BotConnectionProvider): RegisterConnectionResult {
    if (!this.opts.registry) {
      return { ok: false, code: 'REGISTRY_NOT_CONFIGURED', error: 'BotConnectionRegistry is not configured.' };
    }
    return this.opts.registry.registerConnection(provider);
  }

  public async unregisterProvider(connectionId: string): Promise<{ removed: boolean }> {
    if (!this.opts.registry) return { removed: false };
    return this.opts.registry.unregisterConnection(connectionId);
  }

  public listConnectionHealth(): ConnectionHealthSnapshot[] {
    return this.opts.registry ? this.opts.registry.listConnectionHealth() : [];
  }

  public async dispatchMultiConnectionInbound(
    incoming: IncomingRoleEnvelope,
    text: string
  ): Promise<RegistryDispatchResult> {
    if (!this.opts.registry) {
      return {
        ok: false,
        deduplicated: false,
        delivered: false,
        code: 'REGISTRY_NOT_CONFIGURED',
        error: 'BotConnectionRegistry is not configured.',
      };
    }
    return this.opts.registry.dispatchInbound(incoming, text, this.opts.runTurn, {
      installationId: this.opts.installationId,
      ownerAllowedTools: this.opts.ownerAllowedTools,
      inboundEnabled: this.opts.inboundEnabled,
      multiRoleEnabled: this.opts.multiRoleEnabled,
    });
  }

  public async handleInboundMessage(
    incoming: IncomingRoleEnvelope,
    text: string
  ): Promise<BotInboundTurnResult> {
    return this.opts.coordinator.handleInboundTurn(incoming, text, this.opts.runTurn, {
      installationId: this.opts.installationId,
      ownerAllowedTools: this.opts.ownerAllowedTools,
      inboundEnabled: this.opts.inboundEnabled,
    });
  }

  public stopActiveRun(connectionId: string, sessionKey: string, reason?: string): { stopped: boolean } {
    return this.opts.coordinator.stopRoleRun(connectionId, sessionKey, reason);
  }

  public async handleApprovalCallback(
    callbackData: string,
    incoming: IncomingRoleEnvelope
  ): Promise<VerifyApprovalCallbackResult> {
    const verified = this.opts.coordinator.verifyAndConsumeApprovalCallback(callbackData, incoming, {
      inboundEnabled: this.opts.inboundEnabled,
    });
    if (verified.ok && this.opts.onApprovalDecision) {
      await this.opts.onApprovalDecision(verified);
    }
    return verified;
  }
}
