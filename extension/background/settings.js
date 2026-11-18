export const DEFAULT_SETTINGS = { useTabGroup: true };

export async function readSettings(api) {
  return { ...DEFAULT_SETTINGS, ...(await api.storage.local.get(DEFAULT_SETTINGS)) };
}

export function writeSettings(api, changes) {
  return api.storage.local.set(changes);
}
