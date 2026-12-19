// Synthetic manga page used by the dev demos: bubbles with vertical Japanese text + a caption over art.
export function drawFixture() {
  const W = 800;
  const H = 1100;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  // "Artwork": gradient sky, hills, panel borders.
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#9cc3e6');
  g.addColorStop(1, '#3b5168');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2f4a2a';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(80 + i * 140, 1050, 160, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 8;
  ctx.strokeRect(20, 20, W - 40, 520);
  ctx.strokeRect(20, 560, W - 40, 520);

  function bubble(cx, cy, rx, ry) {
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Vertical Japanese text, column by column (right to left).
  function vtext(cols, x, y, size, color = '#000', stroke) {
    ctx.font = `700 ${size}px "Yu Gothic", "Meiryo", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    cols.forEach((col, ci) => {
      [...col].forEach((ch, i) => {
        const px = x - ci * size * 1.15;
        const py = y + i * size;
        if (stroke) {
          ctx.lineWidth = 5;
          ctx.strokeStyle = stroke;
          ctx.strokeText(ch, px, py);
        }
        ctx.fillStyle = color;
        ctx.fillText(ch, px, py);
      });
    });
  }

  bubble(600, 200, 120, 150);
  vtext(['おい！', 'どこへ行く', 'つもりだ？'], 640, 90, 30);
  bubble(220, 380, 150, 110);
  vtext(['ちょっと', 'コンビニ'], 245, 310, 30);
  // Caption over art (white text with black outline).
  vtext(['その夜…'], 120, 600, 34, '#fff', '#000');
  bubble(520, 820, 200, 130);
  vtext(['べ、別に', 'あんたの為じゃ', 'ないんだからね！'], 580, 720, 28);

  return c;
}
