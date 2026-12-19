import {
  ENGINES,
  SOURCE_LANGS,
  LANGUAGES,
  FONTS,
  getSettings,
  setSettings,
  getLibreKey,
  setLibreKey,
} from '../shared/settings.js';

const ENGINE_HINTS = {
  google:
    'Không cần key. Chữ được nhận dạng (OCR) ngay trong trình duyệt rồi dịch bằng Google Translate. Chỉ dịch chữ trong bong bóng thoại nền sáng. Lần đầu sẽ tải dữ liệu OCR (~2–5 MB) cho ngôn ngữ đã chọn.',
  mymemory:
    'Không cần key. OCR trong trình duyệt + MyMemory (API dịch miễn phí chính thức). Hạn mức ~5.000 ký tự/ngày, hoặc ~50.000 nếu nhập email.',
  libre:
    'Tự chạy LibreTranslate (Docker) hoặc dùng một máy chủ bạn tin tưởng. OCR trong trình duyệt, dịch hoàn toàn trên máy chủ bạn chọn.',
};

function updateEngineUi() {
  const engine = $('engine').value;
  $('libreBox').hidden = engine !== 'libre';
  $('myMemoryBox').hidden = engine !== 'mymemory';
  $('engineHint').textContent = ENGINE_HINTS[engine] ?? '';
}

const $ = (id) => document.getElementById(id);

function fillSelect(sel, items, value) {
  for (const it of items) sel.append(new Option(it.label, it.id, false, it.id === value));
}

let savedTimer;
function flashSaved(text = 'Đã lưu') {
  const el = $('saved');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove('show'), 1200);
}

function drawPreview() {
  const c = $('preview');
  const ctx = c.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  ctx.fillStyle = dark ? '#2b2730' : '#f4eef1';
  ctx.fillRect(0, 0, c.width, c.height);
  // A speech bubble.
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(c.width / 2, c.height / 2, 250, 48, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  let text = 'Này! Cậu định đi đâu vào giờ này hả?';
  if ($('uppercase').checked) text = text.toLocaleUpperCase();
  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${$('fontWeight').value} 22px ${$('fontFamily').value}`;
  ctx.fillText(text, c.width / 2, c.height / 2);
}

async function refreshCache() {
  const s = await chrome.runtime.sendMessage({ type: 'mt:cache-stats' });
  $('cacheStats').textContent = s ? `${s.count} ảnh · ${(s.bytes / 1024).toFixed(0)} KB` : '—';
}

async function init() {
  const settings = await getSettings();

  fillSelect($('engine'), ENGINES, settings.engine);
  fillSelect($('sourceLang'), SOURCE_LANGS, settings.sourceLang);
  $('libreUrl').value = settings.libreUrl;
  $('myMemoryEmail').value = settings.myMemoryEmail;
  $('libreKey').value = await getLibreKey();
  updateEngineUi();
  fillSelect($('targetLang'), LANGUAGES, settings.targetLang);
  fillSelect($('fontFamily'), FONTS, settings.fontFamily);
  $('fontWeight').value = settings.fontWeight;
  $('minImageWidth').value = settings.minImageWidth;
  for (const id of ['showHoverButton', 'uppercase']) $(id).checked = !!settings[id];
  $('autoSites').value = (settings.autoSites || []).join('\n');

  for (const id of ['engine', 'sourceLang', 'targetLang', 'fontFamily', 'fontWeight']) {
    $(id).addEventListener('change', async () => {
      await setSettings({ [id]: $(id).value });
      updateEngineUi();
      drawPreview();
      flashSaved();
    });
  }
  for (const id of ['showHoverButton', 'uppercase']) {
    $(id).addEventListener('change', async () => {
      await setSettings({ [id]: $(id).checked });
      drawPreview();
      flashSaved();
    });
  }
  $('minImageWidth').addEventListener('change', async () => {
    const v = Math.max(100, Math.min(2000, Number($('minImageWidth').value) || 300));
    $('minImageWidth').value = v;
    await setSettings({ minImageWidth: v });
    flashSaved();
  });
  $('autoSites').addEventListener('change', async () => {
    const hosts = $('autoSites')
      .value.split(/[\s,]+/)
      .map((h) => h.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase())
      .filter(Boolean);
    $('autoSites').value = [...new Set(hosts)].join('\n');
    await setSettings({ autoSites: [...new Set(hosts)] });
    flashSaved();
  });

  $('libreUrl').addEventListener('change', async () => {
    const url = $('libreUrl').value.trim().replace(/\/+$/, '');
    $('libreUrl').value = url;
    await setSettings({ libreUrl: url });
    flashSaved();
  });
  $('myMemoryEmail').addEventListener('change', async () => {
    await setSettings({ myMemoryEmail: $('myMemoryEmail').value.trim() });
    flashSaved();
  });
  $('libreKey').addEventListener('change', async () => {
    await setLibreKey($('libreKey').value);
    flashSaved();
  });

  $('clearCache').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'mt:cache-clear' });
    await refreshCache();
    flashSaved('Đã xoá bộ nhớ đệm');
  });

  drawPreview();
  refreshCache();
}

init();
