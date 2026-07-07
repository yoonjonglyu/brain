/**
 * GateStore - File-system backed storage for deployment gates.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');

/**
 * GateStore class for persisting gate records on disk.
 */
class GateStore {
  /**
   * @param {Object} options
   * @param {string} [options.dataDir] - Root data directory.
   */
  constructor(options = {}) {
    this.dataDir =
      options.dataDir || path.join(config.get('paths.data'), 'gateway');
    this.gatesDir = path.join(this.dataDir, 'gates');
    this.approvalsDir = path.join(this.dataDir, 'approvals');
    this._ensureDirectories();
  }

  /**
   * Ensure required directories exist.
   * @private
   */
  _ensureDirectories() {
    for (const dir of [this.dataDir, this.gatesDir, this.approvalsDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  }

  /**
   * Read a gate record by ID.
   * @param {string} gateId
   * @returns {Object}
   */
  read(gateId) {
    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Gate ${gateId} not found`);
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  }

  /**
   * Write (upsert) a gate record.
   * @param {Object} gate
   */
  write(gate) {
    const filePath = path.join(this.gatesDir, `${gate.gateId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(gate, null, 2));
  }

  /**
   * Delete a gate record.
   * @param {string} gateId
   * @returns {boolean}
   */
  delete(gateId) {
    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  /**
   * List all gates, optionally filtered by status.
   * @param {string} [status]
   * @returns {Object[]}
   */
  list(status) {
    const files = fs
      .readdirSync(this.gatesDir)
      .filter((f) => f.endsWith('.json'));
    const gates = files.map((f) =>
      JSON.parse(fs.readFileSync(path.join(this.gatesDir, f), 'utf-8')),
    );
    return status ? gates.filter((g) => g.status === status) : gates;
  }

  /**
   * Append an approval/rejection audit record.
   * @param {Object} record
   */
  appendAudit(record) {
    const fileName = `${record.gateId}_${Date.now()}.json`;
    fs.writeFileSync(
      path.join(this.approvalsDir, fileName),
      JSON.stringify(record, null, 2),
    );
  }
}

module.exports = GateStore;
