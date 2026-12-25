/**
 * HarnessClient - Minimal HTTP client for the Harness REST API.
 */

export interface HarnessClientOptions {
  apiUrl?: string;
  apiKey?: string;
}

/**
 * HarnessClient class for interacting with Harness platform endpoints.
 */
export class HarnessClient {
  public apiUrl: string;
  public apiKey: string;

  constructor(options: HarnessClientOptions = {}) {
    this.apiUrl = (options.apiUrl || 'https://app.harness.io/api').replace(/\/$/, '');
    this.apiKey = options.apiKey || '';
  }

  async request(endpoint: string, options: any = {}): Promise<any> {
    const url = `${this.apiUrl}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    try {
      const res = await fetch(url, {
        ...options,
        headers,
        signal: options.signal || AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new Error(`Harness API ${res.status}: ${await res.text()}`);
      }
      return res.status === 204 ? null : res.json();
    } catch (error: any) {
      throw new Error(`Harness request failed: ${error.message}`);
    }
  }

  getPipeline(accountId: string, pipelineId: string): Promise<any> {
    return this.request(`/v1/pipelines/${pipelineId}?accountId=${accountId}`, {
      method: 'GET',
    });
  }

  resumeExecution(executionId: string, stageId: string, action: 'approve' | 'reject'): Promise<any> {
    return this.request(`/v1/executions/${executionId}/stages/${stageId}`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }
}

export default HarnessClient;
