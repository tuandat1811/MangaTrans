// Settings shared by the service worker, content script, popup and options page.
// Non-secret settings live in storage.sync; the LibreTranslate key stays in storage.local (never synced).

export const ENGINES = [
  { id: 'google', label: 'Google Translate' },
  { id: 'mymemory', label: 'MyMemory (có hạn mức/ngày)' },
  { id: 'libre', label: 'LibreTranslate (cần máy chủ)' },
];

// Source language of the comic, used to pick the OCR model.
export const SOURCE_LANGS = [
  { id: 'ja', label: 'Tiếng Nhật (manga)' },
  { id: 'ko', label: 'Tiếng Hàn (manhwa)' },
  { id: 'zh', label: 'Tiếng Trung giản thể (manhua)' },
  { id: 'zh-TW', label: 'Tiếng Trung phồn thể' },
  { id: 'en', label: 'Tiếng Anh' },
];

// `id` is what the model is told; `label` is what the user sees.
export const LANGUAGES = [
  { id: 'Vietnamese', label: 'Tiếng Việt' },
  { id: 'English', label: 'English' },
  { id: 'Simplified Chinese', label: '简体中文' },
  { id: 'Japanese', label: '日本語' },
  { id: 'Korean', label: '한국어' },
  { id: 'Thai', label: 'ภาษาไทย' },
  { id: 'Indonesian', label: 'Bahasa Indonesia' },
  { id: 'Spanish', label: 'Español' },
  { id: 'French', label: 'Français' },
  { id: 'German', label: 'Deutsch' },
  { id: 'Portuguese', label: 'Português' },
  { id: 'Russian', label: 'Русский' },
];

export const FONTS = [
  { id: '"Segoe UI", "Noto Sans", Roboto, Arial, sans-serif', label: 'Sans (Segoe UI / Noto Sans)' },
  { id: '"Comic Sans MS", "Comic Neue", "Segoe UI", sans-serif', label: 'Comic Sans' },
  { id: 'Tahoma, Verdana, "Segoe UI", sans-serif', label: 'Tahoma' },
  { id: '"Times New Roman", "Noto Serif", Georgia, serif', label: 'Serif (Times New Roman)' },
  { id: '"Patrick Hand", "Segoe Print", "Comic Sans MS", cursive', label: 'Viết tay (Segoe Print)' },
];

export const DEFAULTS = {
  engine: 'google',
  sourceLang: 'ja',
  libreUrl: '',
  myMemoryEmail: '',
  targetLang: 'Vietnamese',
  fontFamily: FONTS[0].id,
  fontWeight: '700',
  uppercase: false,
  minImageWidth: 300,
  showHoverButton: true,
  autoSites: [],
};

// Settings whose change requires a new OCR + translation (part of the cache key).
export const TRANSLATE_KEYS = ['engine', 'sourceLang', 'targetLang'];
// Settings whose change only requires re-drawing text.
export const RENDER_KEYS = ['fontFamily', 'fontWeight', 'uppercase'];

export async function getSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  // An engine that no longer exists falls back to the default one.
  if (!ENGINES.some((e) => e.id === s.engine)) s.engine = DEFAULTS.engine;
  return s;
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}

export async function getLibreKey() {
  const { libreKey } = await chrome.storage.local.get('libreKey');
  return libreKey || '';
}

export async function setLibreKey(libreKey) {
  await chrome.storage.local.set({ libreKey: libreKey.trim() });
}
