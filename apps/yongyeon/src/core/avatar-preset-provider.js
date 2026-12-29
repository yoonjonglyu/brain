// apps/yongyeon/src/core/avatar-preset-provider.js
// Domain-neutral read-only visual metadata provider for agent cards (Play & Work shared contract).

export function createAvatarPresetProvider({
  listAgentAvatars = () => ({}),
  getMetaverseAvatars = () => ({}),
  listModAvatarPresets = () => [],
  listBuiltinArchetypes = () => [],
} = {}) {
  const safeListModPresets = () => {
    const raw = listModAvatarPresets();
    return Array.isArray(raw) ? raw : [];
  };

  const findModPreset = (presetId) => {
    if (!presetId) return null;
    const id = String(presetId).trim();
    return safeListModPresets().find((p) => p && (p.id === id || p.presetId === id || p.archetype === id)) || null;
  };

  return {
    getCardVisual(botId, { name = '', role = '', accentColor = '#7dd3fc' } = {}) {
      const id = String(botId || '').trim();
      const customAvatars = listAgentAvatars() || {};
      const custom = id ? customAvatars[id] : null;
      const metaAvatars = getMetaverseAvatars() || {};
      const meta = id ? metaAvatars[id] : null;

      let icon = typeof meta?.icon === 'string' && meta.icon ? meta.icon : '🤖';
      let color = typeof meta?.color === 'string' && meta.color ? meta.color : accentColor;
      let presetId = typeof meta?.presetId === 'string' && meta.presetId ? meta.presetId : null;
      let portraitUrl = null;
      let source = 'default';

      if (custom && typeof custom.url === 'string' && custom.url) {
        portraitUrl = custom.url;
        source = 'custom-vrm';
      } else {
        const modPreset = findModPreset(presetId);
        if (modPreset) {
          portraitUrl = modPreset.portraitUrl || modPreset.thumbnailUrl || modPreset.previewUrl || null;
          if (typeof modPreset.icon === 'string' && modPreset.icon) icon = modPreset.icon;
          source = 'mod-preset';
        }
      }

      return Object.freeze({
        botId: id,
        displayName: name || id,
        role: role || '',
        badge: role || 'agent',
        icon,
        accentColor: color || '#7dd3fc',
        portraitUrl,
        presetId,
        source,
      });
    },

    listPresets() {
      const out = [];
      const seen = new Set();

      for (const item of listBuiltinArchetypes() || []) {
        const id = typeof item === 'string' ? item : item?.id;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(Object.freeze({
          id,
          label: typeof item === 'object' && item?.label ? String(item.label) : id,
          source: 'builtin',
          portraitUrl: typeof item === 'object' && item?.portraitUrl ? item.portraitUrl : null,
        }));
      }

      for (const item of safeListModPresets()) {
        const id = item?.id || item?.presetId || item?.archetype;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(Object.freeze({
          id: String(id),
          label: item?.label || item?.name || String(id),
          source: 'mod-preset',
          portraitUrl: item?.portraitUrl || item?.thumbnailUrl || item?.previewUrl || null,
        }));
      }

      return Object.freeze(out);
    },
  };
}
