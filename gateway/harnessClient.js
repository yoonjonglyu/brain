/**
 * HarnessClient - Minimal HTTP client for the Harness REST API.
 */

'use strict';

/**
 * HarnessClient class for interacting with Harness platform endpoints.
 */
class HarnessClient {
  /**
   * @param {Object} options
   * @param {string} [options.apiUrl] - Harness API base URL.
   * @param {string} [options.apiKey] - Harness API key.
   */
  constructor(options = {}) {
    this.apiUrl = (options.apiUrl || 'https://app.harness.io/api').replace(/\/$$/, '');
    this.apiKey = options.apiKey || '';
  }

  /**
   * Perform an authenticated request to the Harness API.
   * @param {string} endpoint - Path starting with `/`.
   * @param {Object} [options] - fetch options.
   * @returns {Promise<Object>}
   */
  async request(endpoint, options = {}) {
    const url = `${this.apiUrl}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    try {
      const res = await fetch(url, { ...options, headers });
      if (!res.ok) {
        throw new Error(`Harness API ${res.status}: ${await res.text()}`);
      }
      return res.status === 204 ? null : res.json();
    } catch (error) {
      throw new Error(`Harness request failed: ${error.message}`);
    }
  }

  /**
   * Fetch pipeline execution status.
   * @param {string} accountId
   * @param {string} pipelineId
   * @returns {Promise<Object>}
   */
  getPipeline(accountId, pipelineId) {
    return this.request(`/v1/pipelines/${pipelineId}?accountId=${accountId}`, {
      method: 'GET',
    });
  }

  /**
   * Resume a pipeline execution after a gate approval.
   * @param {string} executionId
   * @param {string} stageId
   * @param {string} action - 'approve' | 'reject'
   * @returns {Promise<Object>}
   */
  resumeExecution(executionId, stageId, action) {
    return this.request(`/v1/executions/${executionId}/stages/${stageId}`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }
}

module.exports = HarnessClient;
