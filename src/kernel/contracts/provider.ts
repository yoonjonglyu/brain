// src/kernel/contracts/provider.ts

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'model';
  content: string;
}

export interface ModelGenerateOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stopSequences?: string[];
  [key: string]: any;
}

export interface ModelProviderContract {
  id: string;
  generate(prompt: string | ModelMessage[], options?: ModelGenerateOptions): Promise<string>;
  stream?(prompt: string | ModelMessage[], options?: ModelGenerateOptions): AsyncIterable<string>;
}

