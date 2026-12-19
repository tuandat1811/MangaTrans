// Free machine-translation engines (no API key needed, except an optional LibreTranslate key).
// - Google: the public endpoint Google's own browser translator uses (free, unofficial, rate-limited).
// - MyMemory: official free API (anonymous ~5,000 chars/day; ~50,000 with a contact email).
// - LibreTranslate: open source, self-hosted or any instance the user trusts.
import { UserError } from './errors.js';

// Codes per engine for our target-language ids (see LANGUAGES in settings.js).
const TARGET = {
  Vietnamese: { google: 'vi', mymemory: 'vi', libre: 'vi' },
  English: { google: 'en', mymemory: 'en', libre: 'en' },
  'Simplified Chinese': { google: 'zh-CN', mymemory: 'zh-CN', libre: 'zh-Hans' },
  Japanese: { google: 'ja', mymemory: 'ja', libre: 'ja' },
  Korean: { google: 'ko', mymemory: 'ko', libre: 'ko' },
  Thai: { google: 'th', mymemory: 'th', libre: 'th' },
  Indonesian: { google: 'id', mymemory: 'id', libre: 'id' },
  Spanish: { google: 'es', mymemory: 'es', libre: 'es' },
  French: { google: 'fr', mymemory: 'fr', libre: 'fr' },
  German: { google: 'de', mymemory: 'de', libre: 'de' },
  Portuguese: { google: 'pt', mymemory: 'pt', libre: 'pt' },
  Russian: { google: 'ru', mymemory: 'ru', libre: 'ru' },
};

// Codes per engine for the OCR source language.
const SOURCE = {
  ja: { google: 'ja', mymemory: 'ja', libre: 'ja' },
  ko: { google: 'ko', mymemory: 'ko', libre: 'ko' },
  zh: { google: 'zh-CN', mymemory: 'zh-CN', libre: 'zh-Hans' },
  'zh-TW': { google: 'zh-TW', mymemory: 'zh-TW', libre: 'zh-Hant' },
  en: { google: 'en', mymemory: 'en', libre: 'en' },
};

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

async function checkedJson(res, engine) {
  if (res.status === 429) throw new UserError('RATE_LIMIT', `${engine} đang giới hạn số lượt dịch. Đợi một lúc rồi thử lại.`);
  if (!res.ok) throw new UserError('FREE_ENGINE', `${engine} trả về lỗi HTTP ${res.status}.`);
  return res.json();
}

// --- Google Translate (translate.googleapis.com, client=gtx) -----------------------------

async function google(texts, from, to) {
  return mapLimit(texts, 4, async (text) => {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t' +
      `&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}&q=${encodeURIComponent(text)}`;
    const json = await checkedJson(await fetch(url, { credentials: 'omit' }), 'Google Translate');
    return (json?.[0] ?? []).map((seg) => seg?.[0] ?? '').join('');
  });
}

// --- MyMemory (api.mymemory.translated.net) --------------------------------------------

async function mymemory(texts, from, to, { myMemoryEmail }) {
  return mapLimit(texts, 3, async (text) => {
    let url =
      'https://api.mymemory.translated.net/get' +
      `?q=${encodeURIComponent(text.slice(0, 500))}&langpair=${encodeURIComponent(from)}|${encodeURIComponent(to)}`;
    if (myMemoryEmail) url += `&de=${encodeURIComponent(myMemoryEmail)}`;
    const json = await checkedJson(await fetch(url, { credentials: 'omit' }), 'MyMemory');
    if (json.quotaFinished || Number(json.responseStatus) === 429)
      throw new UserError('RATE_LIMIT', 'MyMemory đã hết hạn mức miễn phí hôm nay. Thêm email trong Cài đặt để tăng hạn mức, hoặc đổi engine.');
    if (Number(json.responseStatus) !== 200) throw new UserError('FREE_ENGINE', `MyMemory: ${json.responseDetails || json.responseStatus}`);
    return json.responseData?.translatedText ?? '';
  });
}

// --- LibreTranslate (self-hosted or a public instance) ----------------------------------

async function libre(texts, from, to, { libreUrl, libreKey }) {
  if (!libreUrl) throw new UserError('LIBRE_URL', 'Chưa nhập địa chỉ máy chủ LibreTranslate trong Cài đặt.');
  const res = await fetch(`${libreUrl.replace(/\/+$/, '')}/translate`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts, source: from, target: to, format: 'text', ...(libreKey ? { api_key: libreKey } : {}) }),
  });
  const json = await checkedJson(res, 'LibreTranslate');
  const out = json.translatedText;
  return Array.isArray(out) ? out : [out];
}

const ENGINES = { google, mymemory, libre };
export const ENGINE_NAMES = { google: 'Google Translate', mymemory: 'MyMemory', libre: 'LibreTranslate' };

/**
 * Translate a list of strings with a free engine.
 * @param {'google'|'mymemory'|'libre'} engine
 */
export async function translateTexts(engine, texts, sourceLang, targetLang, extra = {}) {
  if (texts.length === 0) return [];
  const fn = ENGINES[engine];
  if (!fn) throw new UserError('ENGINE', `Engine không hợp lệ: ${engine}`);
  const from = SOURCE[sourceLang]?.[engine] ?? 'auto';
  const to = TARGET[targetLang]?.[engine] ?? 'en';
  try {
    return await fn(texts, from, to, extra);
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('FREE_ENGINE', `Không gọi được ${ENGINE_NAMES[engine]}: ${e?.message ?? e}`);
  }
}
