// src/kernel/tool-facade.ts
// Pure Layer-0 live Proxy facade for the agent-tools registry (eliminates core -> agent-tools mutual dependency).

const fallbackTarget: Record<string, any> = {
  listSkills: () => [],
  getFunctionMetadata: () => null,
  run: async () => {
    throw new Error('Tool facade not registered (import agent-tools/index.js or composition/bootstrap.js).');
  },
};

let _facade: Record<string, any> | null = null;

export function registerToolFacade(facade: Record<string, any>): void {
  _facade = facade;
}

export function isToolFacadeRegistered(): boolean {
  return _facade !== null;
}

export const toolFacade: Record<string, any> = new Proxy(fallbackTarget, {
  get(_target, prop, receiver) {
    const active = _facade || fallbackTarget;
    if (prop in active) {
      return Reflect.get(active, prop, receiver);
    }
    return Reflect.get(fallbackTarget, prop, receiver);
  },
  set(_target, prop, value, receiver) {
    const active = _facade || fallbackTarget;
    return Reflect.set(active, prop, value, receiver);
  },
  has(_target, prop) {
    const active = _facade || fallbackTarget;
    return prop in active || prop in fallbackTarget;
  },
  ownKeys() {
    const active = _facade || fallbackTarget;
    return Reflect.ownKeys(active);
  },
  getOwnPropertyDescriptor(_target, prop) {
    const active = _facade || fallbackTarget;
    const desc = Reflect.getOwnPropertyDescriptor(active, prop);
    return desc ?? Reflect.getOwnPropertyDescriptor(fallbackTarget, prop);
  },
  deleteProperty(_target, prop) {
    const active = _facade || fallbackTarget;
    return Reflect.deleteProperty(active, prop);
  },
});

export default toolFacade;
