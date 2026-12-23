// The host remains responsible for registration, authorization and lifecycle.
export function definePlugin(manifest) {
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim() ||
      typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new TypeError('A Brain plugin requires a non-empty name and version.');
  }
  for (const key of ['tools', 'commands', 'middlewares']) {
    if (manifest[key] !== undefined && !Array.isArray(manifest[key])) {
      throw new TypeError(`Plugin ${key} must be an array.`);
    }
  }
  return manifest;
}
