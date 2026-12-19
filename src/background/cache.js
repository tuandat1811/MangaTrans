// Translation cache in storage.local (unlimitedStorage). Stores only region JSON, not images.
const PREFIX = 'tc:';
const MAX_ENTRIES = 3000;
let writes = 0;

export async function getCached(key) {
  const k = PREFIX + key;
  const got = await chrome.storage.local.get(k);
  return got[k]?.r ?? null;
}

export async function setCached(key, result) {
  await chrome.storage.local.set({ [PREFIX + key]: { t: Date.now(), r: result } });
  if (++writes % 50 === 0) prune().catch(() => {});
}

async function entries() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith(PREFIX));
}

async function prune() {
  const list = await entries();
  if (list.length <= MAX_ENTRIES) return;
  list.sort((a, b) => a[1].t - b[1].t);
  await chrome.storage.local.remove(list.slice(0, list.length - MAX_ENTRIES).map(([k]) => k));
}

export async function cacheStats() {
  const list = await entries();
  const bytes = list.reduce((sum, [k, v]) => sum + k.length + JSON.stringify(v).length, 0);
  return { count: list.length, bytes };
}

export async function clearCache() {
  const list = await entries();
  await chrome.storage.local.remove(list.map(([k]) => k));
}
