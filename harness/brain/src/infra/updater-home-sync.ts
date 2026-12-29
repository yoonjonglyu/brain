// src/infra/updater-home-sync.ts
// Safe ~/.brain/config and ~/.brain/profiles synchronization (preserves user customizations & .env secrets)

import fs from 'fs';
import path from 'path';
import { readJson, writeJsonAtomic, ensureDir, cloneDeep } from './fs-utils.js';
import { mergeModelsJson, mergePolicyJson } from './updater-helpers.js';
import type { HomeSyncOptions, HomeSyncResult } from './updater-types.js';

export function syncUserHomeAssetsImpl(
  pkgRoot: string,
  userHome: string,
  opts: HomeSyncOptions = {}
): HomeSyncResult {
  const createBackup = opts.createBackup !== false;
  const overwriteBuiltins = opts.overwriteBuiltins === true;

  const userConfigDir = path.join(userHome, 'config');
  const userProfilesDir = path.join(userHome, 'profiles');
  ensureDir(userHome);
  ensureDir(userConfigDir);
  ensureDir(userProfilesDir);
  ensureDir(path.join(userHome, 'backups'));
  ensureDir(path.join(userHome, 'data', 'dolls'));

  const settingsPreserved = fs.existsSync(path.join(userConfigDir, 'settings.json'));
  const methodologyRulesPreserved = fs.existsSync(path.join(userConfigDir, 'methodology-rules.json'));

  const modelsAdded: string[] = [];
  const endpointsAdded: string[] = [];
  const presetsUpdated: string[] = [];
  const policyFieldsAdded: string[] = [];
  const profilesAdded: string[] = [];
  const profilesUpdated: string[] = [];
  const profilesSkippedCustom: string[] = [];
  const backups: string[] = [];

  const backupFile = (targetPath: string) => {
    if (!createBackup || !fs.existsSync(targetPath)) return;
    const bakPath = `${targetPath}.bak`;
    fs.copyFileSync(targetPath, bakPath);
    backups.push(bakPath);
  };

  // 1. config/models.json
  const pkgModelsPath = path.join(pkgRoot, 'config', 'models.json');
  const userModelsPath = path.join(userConfigDir, 'models.json');
  if (fs.existsSync(pkgModelsPath)) {
    const pkgModels = readJson<Record<string, any>>(pkgModelsPath);
    if (pkgModels) {
      if (!fs.existsSync(userModelsPath)) {
        fs.copyFileSync(pkgModelsPath, userModelsPath);
        modelsAdded.push(...Object.keys(pkgModels.models || {}));
        endpointsAdded.push(...Object.keys(pkgModels.endpoints || {}));
      } else {
        const userModels = readJson<Record<string, any>>(userModelsPath);
        if (userModels) {
          const mergedRes = mergeModelsJson(pkgModels, userModels);
          if (mergedRes.changed) {
            backupFile(userModelsPath);
            writeJsonAtomic(userModelsPath, mergedRes.merged);
            modelsAdded.push(...mergedRes.modelsAdded);
            endpointsAdded.push(...mergedRes.endpointsAdded);
            presetsUpdated.push(...mergedRes.presetsUpdated);
          }
        }
      }
    }
  }

  // 2. config/harness-policy.json
  const pkgPolicyPath = path.join(pkgRoot, 'config', 'harness-policy.json');
  const userPolicyPath = path.join(userConfigDir, 'harness-policy.json');
  if (fs.existsSync(pkgPolicyPath)) {
    const pkgPolicy = readJson<Record<string, any>>(pkgPolicyPath);
    if (pkgPolicy) {
      if (!fs.existsSync(userPolicyPath)) {
        fs.copyFileSync(pkgPolicyPath, userPolicyPath);
        policyFieldsAdded.push(...Object.keys(pkgPolicy));
      } else {
        const userPolicy = readJson<Record<string, any>>(userPolicyPath);
        if (userPolicy) {
          const mergedRes = mergePolicyJson(pkgPolicy, userPolicy);
          if (mergedRes.changed) {
            backupFile(userPolicyPath);
            writeJsonAtomic(userPolicyPath, mergedRes.merged);
            policyFieldsAdded.push(...mergedRes.policyFieldsAdded);
          }
        }
      }
    }
  }

  // 3. Built-in profiles (preserve isUserCustom: true unless overwriteBuiltins=true)
  const pkgProfilesDir = path.join(pkgRoot, 'config', 'profiles');
  if (fs.existsSync(pkgProfilesDir)) {
    const files = fs.readdirSync(pkgProfilesDir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const pkgFile = path.join(pkgProfilesDir, file);
      const userFile = path.join(userProfilesDir, file);
      const pkgRaw = fs.readFileSync(pkgFile, 'utf8');
      const pkgProfile = readJson<Record<string, any>>(pkgFile);
      if (!pkgProfile) continue;
      const profileId = String(pkgProfile.profileId || file.replace(/\.json$/, ''));

      if (!fs.existsSync(userFile)) {
        fs.writeFileSync(userFile, pkgRaw, 'utf8');
        profilesAdded.push(profileId);
        continue;
      }

      const userProfile = readJson<Record<string, any>>(userFile);
      if (!userProfile) {
        backupFile(userFile);
        fs.writeFileSync(userFile, pkgRaw, 'utf8');
        profilesUpdated.push(profileId);
        continue;
      }

      if (userProfile.isUserCustom === true && !overwriteBuiltins) {
        if (pkgProfile.memoryPolicy && !userProfile.memoryPolicy) {
          backupFile(userFile);
          const updatedCustom = cloneDeep(userProfile);
          updatedCustom.memoryPolicy = cloneDeep(pkgProfile.memoryPolicy);
          writeJsonAtomic(userFile, updatedCustom);
          profilesUpdated.push(profileId);
        } else {
          profilesSkippedCustom.push(profileId);
        }
        continue;
      }

      if (overwriteBuiltins || JSON.stringify(userProfile) !== JSON.stringify(pkgProfile)) {
        backupFile(userFile);
        fs.writeFileSync(userFile, pkgRaw, 'utf8');
        profilesUpdated.push(profileId);
      }
    }
  }

  const parts: string[] = [];
  if (modelsAdded.length > 0) parts.push(`models +${modelsAdded.length}`);
  if (endpointsAdded.length > 0) parts.push(`endpoints +${endpointsAdded.length}`);
  if (presetsUpdated.length > 0) parts.push(`presets +${presetsUpdated.length}`);
  if (policyFieldsAdded.length > 0) parts.push(`policy +${policyFieldsAdded.length}`);
  if (profilesAdded.length > 0) parts.push(`profiles +${profilesAdded.length}`);
  if (profilesUpdated.length > 0) parts.push(`profiles updated ${profilesUpdated.length}`);
  if (profilesSkippedCustom.length > 0) parts.push(`custom preserved ${profilesSkippedCustom.length}`);
  if (settingsPreserved) parts.push('settings.json preserved');
  if (methodologyRulesPreserved) parts.push('methodology-rules.json preserved');
  const summary =
    parts.length > 0
      ? `Synced ${userHome}: ${parts.join(', ')} (${backups.length} backup(s))`
      : `Home assets already up to date (${userHome})`;

  return {
    userHome,
    modelsAdded,
    endpointsAdded,
    presetsUpdated,
    policyFieldsAdded,
    profilesAdded,
    profilesUpdated,
    profilesSkippedCustom,
    settingsPreserved,
    backups,
    summary,
  };
}
