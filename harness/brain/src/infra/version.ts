// src/infra/version.ts
// Single Source of Truth for Brain Harness versions

import fs from 'fs';
import path from 'path';

function resolvePackageVersion(): string {
  const candidates = [
    path.resolve(import.meta.dirname, '..', '..', 'package.json'),
    path.resolve(import.meta.dirname, '..', '..', '..', 'package.json'),
  ];
  for (const pkgPath of candidates) {
    try {
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
          return pkg.version.trim();
        }
      }
    } catch (_) {}
  }
  return '2.0.10';
}

export const PACKAGE_VERSION = resolvePackageVersion();
export const PROTOCOL_VERSION = '2.3.0';

export default {
  PACKAGE_VERSION,
  PROTOCOL_VERSION,
};
