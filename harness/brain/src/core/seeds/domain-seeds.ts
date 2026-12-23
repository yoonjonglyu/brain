// src/core/seeds/domain-seeds.ts
// Baseline seed lessons for Domain Library (Google Research Harness² Open-World Adaptation)

import type { DomainLesson } from 'types';

export const SEED_DOMAIN_LESSONS: Record<string, DomainLesson[]> = {
  cron: [
    {
      id: 'seed-cron-telegram-delivery',
      timestamp: new Date().toISOString(),
      taskSummary: 'Cronjob scheduling and Telegram notification dispatching',
      success: true,
      keyLearnings: [
        'When registering a Telegram delivery cron job, do not inspect the .env file directly; specify deliver: "telegram" instead (the internal delivery engine automatically injects the bot token and recipient).',
        'Access to .env is blocked by security guardrails, so do not make repeated attempts to read secret files.',
      ],
      toolGuidance: [
        'Calling cron.scheduleCronAsync({ name, schedule, prompt, deliver: "telegram" }) safely integrates immediately.',
      ],
    },
  ],
  security: [
    {
      id: 'seed-security-guardrails',
      timestamp: new Date().toISOString(),
      taskSummary: 'Path security guardrails and sensitive file protection',
      success: true,
      keyLearnings: [
        'Sensitive files such as .env, .git, and *.token are blocked from reading/writing by path-guard, so do not attempt to open them directly.',
        'Required configuration values are already injected into the execution context by the system, so there is no need to search environment variable files.',
      ],
      toolGuidance: [
        'If a guardrail block error occurs, immediately change your approach and use an alternative tool.',
      ],
    },
  ],
  'software-engineering': [
    {
      id: 'seed-software-engineering',
      timestamp: new Date().toISOString(),
      taskSummary: 'Software Engineering Best Practices and Regression Testing',
      success: true,
      keyLearnings: [
        'After modifying code, always run automated unit tests to verify there are no regression bugs.',
        'Separate complex modules according to the Single Responsibility Principle and minimize the impact of changes.',
      ],
      toolGuidance: [
        'Maintain sandbox and hermetic isolation when running tests.',
      ],
    },
  ],
  '3d-graphics': [
    {
      id: 'seed-3d-graphics',
      timestamp: new Date().toISOString(),
      taskSummary: '3D Graphics and Mesh Generation Fallbacks',
      success: true,
      keyLearnings: [
        'When generating 3D meshes, support a Python 3D bridge and direct Wavefront .obj writing to account for environments without the Blender CLI.',
      ],
      toolGuidance: [
        'If invoking Blender fails in a headless environment, immediately try pure script-based generation.',
      ],
    },
  ],
};
