// Dev harness for the redraw step. Build: npm run demo, then open test/render-demo.html.
import { renderTranslated } from '../src/content/render.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { drawFixture } from './fixture.js';

const c = drawFixture();
const regions = [
  { x0: 548, y0: 88, x1: 657, y1: 302, kind: 'speech', translation: 'Này! Cậu định đi đâu vào giờ này hả?' },
  { x0: 194, y0: 308, x1: 263, y1: 432, kind: 'speech', translation: 'Ra cửa hàng tiện lợi tí thôi.' },
  { x0: 101, y0: 598, x1: 139, y1: 740, kind: 'narration', translation: 'Đêm hôm đó…' },
  { x0: 486, y0: 718, x1: 597, y1: 924, kind: 'speech', translation: 'Đ-đừng có hiểu lầm, không phải tôi làm vì cậu đâu đấy!' },
];

const src = c.toDataURL('image/png');
document.getElementById('before').src = src;
renderTranslated(src, regions, DEFAULTS).then((blob) => {
  document.getElementById('after').src = URL.createObjectURL(blob);
  document.title = 'done';
});
