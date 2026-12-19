import { ENGINES, SOURCE_LANGS, LANGUAGES, getSettings, setSettings } from '../shared/settings.js';

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(message, frameId = 0) {
  const tab = await activeTab();
  if (!tab?.id) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, message, frameId === null ? undefined : { frameId });
  } catch {
    return null; // no content script (chrome:// pages, the Web Store, or the page predates install)
  }
}

async function refreshStatus() {
  const s = await sendToTab({ type: 'mt:status' });
  const el = $('status');
  if (!s) {
    el.textContent = 'Không chạy được trên trang này. Nếu vừa cài extension, hãy tải lại trang.';
    for (const id of ['translateAll', 'toggleAll', 'auto']) $(id).disabled = true;
    return null;
  }
  $('host').textContent = s.host || 'trang này';
  $('auto').checked = s.auto;
  const parts = [`${s.candidates} ảnh truyện`];
  if (s.done) parts.push(`${s.done} đã dịch`);
  if (s.loading) parts.push(`${s.loading} đang dịch`);
  if (s.errors) parts.push(`${s.errors} lỗi`);
  el.textContent = parts.join(' · ');
  return s;
}

async function init() {
  const settings = await getSettings();
  const sel = $('targetLang');
  for (const l of LANGUAGES) sel.append(new Option(l.label, l.id, false, l.id === settings.targetLang));
  sel.addEventListener('change', () => setSettings({ targetLang: sel.value }));

  const engineSel = $('engine');
  for (const e of ENGINES) engineSel.append(new Option(e.label, e.id, false, e.id === settings.engine));
  const srcSel = $('sourceLang');
  for (const l of SOURCE_LANGS) srcSel.append(new Option(l.label, l.id, false, l.id === settings.sourceLang));
  srcSel.addEventListener('change', () => setSettings({ sourceLang: srcSel.value }));
  engineSel.addEventListener('change', () => setSettings({ engine: engineSel.value }));
  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

  $('translateAll').addEventListener('click', async () => {
    await sendToTab({ type: 'mt:translate-all' }, null); // all frames
    setTimeout(refreshStatus, 300);
  });
  $('toggleAll').addEventListener('click', () => sendToTab({ type: 'mt:toggle-all' }, null));

  $('auto').addEventListener('change', async (e) => {
    const checked = e.target.checked; // read before refreshStatus() overwrites it
    const s = await sendToTab({ type: 'mt:status' });
    if (!s?.host) return;
    const { autoSites } = await getSettings();
    const set = new Set(autoSites);
    if (checked) set.add(s.host);
    else set.delete(s.host);
    await setSettings({ autoSites: [...set] });
  });

  await refreshStatus();
  setInterval(refreshStatus, 1500);
}

init();
