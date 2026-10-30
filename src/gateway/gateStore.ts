/**
 * GateStore - File-system backed storage for deployment gates.
 */

import fs from 'fs';
import path from 'path';
import config from '../infra/config';

export interface GateStoreOptions {
  dataDir?: string;
}

export interface GateRecord {
  gateId: string;
  status: string;
  pipelineName?: string;
  stageName?: string;
  [key: string]: any;
}

/**
 * GateStore class for persisting gate records on disk.
 */
export class GateStore {
  public dataDir: string;
  public gatesDir: string;
  public approvalsDir: string;

  constructor(options: GateStoreOptions = {}) {
    this.dataDir =
      options.dataDir || path.join(config.get('paths.data', './data'), 'gateway');
    this.gatesDir = path.join(this.dataDir, 'gates');
    this.approvalsDir = path.join(this.dataDir, 'approvals');
    this._ensureDirectories();
  }

  private _ensureDirectories(): void {
    for (const dir of [this.dataDir, this.gatesDir, this.approvalsDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  }

  read(gateId: string): GateRecord {
    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Gate ${gateId} not found`);
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  }

  write(gate: GateRecord): void {
    const filePath = path.join(this.gatesDir, `${gate.gateId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(gate, null, 2));
  }

  delete(gateId: string): boolean {
    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  list(status?: string): GateRecord[] {
    const files = fs
      .readdirSync(this.gatesDir)
      .filter((f) => f.endsWith('.json'));
    const gates: GateRecord[] = files.map((f) =>
      JSON.parse(fs.readFileSync(path.join(this.gatesDir, f), 'utf-8')),
    );
    return status ? gates.filter((g) => g.status === status) : gates;
  }

  appendAudit(record: any): void {
    const fileName = `${record.gateId}_${Date.now()}.json`;
    fs.writeFileSync(
      path.join(this.approvalsDir, fileName),
      JSON.stringify(record, null, 2),
    );
  }
}

export default GateStore;
module.exports = GateStore;

