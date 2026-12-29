// src/kernel/contracts/prompt.ts
// Pure Layer-0 contract for prompt composition (eliminates core/context -> prompts upward coupling).

import type { TurnInput } from 'types';

export interface PromptComposeResultContract {
  system: string;
  user: string;
  contextPlan?: any;
}

export interface PromptBookContract {
  compose(
    roleId: string,
    templateId: string | null | undefined,
    activeGuards: string[],
    userInput: TurnInput,
    options?: Record<string, any>
  ): PromptComposeResultContract;
}
