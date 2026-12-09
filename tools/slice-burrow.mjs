// Recorta assets/burrow.png (entrar / salir de la madriguera) en frames con
// fondo transparente y los alinea para que el cráter quede quieto.
// Uso: npm run sprites:burrow
//
// A diferencia de la hoja principal, aquí cada frame trae el conejo y el
// cráter (a veces separados), así que se recorta por la cuadrícula fija de la
// hoja en vez de por componentes conectadas.

import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const SRC = "assets/burrow.png";
const OUT = "public/sprites";
const DEBUG = "tools/debug";

// Cajas de la cuadrícula (por dentro de las esquinas), 5 columnas x 2 filas.
const COLS = [[46, 270], [303, 527], [560, 784], [817, 1041], [1074, 1298]];
const ROWS = [["burrowin", 196, 405], ["burrowout", 506, 700]];

const BG = [12, 17, 24]; // azul noche del fondo de esta hoja
const BG_DIST = 22; // distancia máxima al color de fondo para considerarlo fondo
const INK = [26, 24, 56];
const SCALE = 0.84; // esta hoja viene dibujada algo más grande que la principal

const { data, info } = await sharp(SRC).sharpen({ sigma: 0.7, m1: 0.6, m2: 1.2 }).raw().toBuffer({ resolveWithObject: true });
const W = info.width, C = info.channels;
const px = (x, y) => (y * W + x) * C;
const isBg = (x, y) => {
  const i = px(x, y);
  return Math.max(Math.abs(data[i] - BG[0]), Math.abs(data[i + 1] - BG[1]), Math.abs(data[i + 2] - BG[2])) < BG_DIST;
};

function erode(m, w, h) {
  const o = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      o[k] = m[k] && m[k - 1] && m[k + 1] && m[k - w] && m[k + w] ? 1 : 0;
    }
  return o;
}
function dilate(m, w, h) {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      o[k] = m[k] || (x > 0 && m[k - 1]) || (x < w - 1 && m[k + 1]) || (y > 0 && m[k - w]) || (y < h - 1 && m[k + w]) ? 1 : 0;
    }
  return o;
}
function dropSpecks(m, w, h, minArea) {
  const seen = new Uint8Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const comp = [s];
    seen[s] = 1;
    for (let i = 0; i < comp.length; i++) {
      const p = comp[i], x = p % w, y = (p / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (m[q] && !seen[q]) { seen[q] = 1; comp.push(q); }
      }
    }
    if (comp.length < minArea) for (const p of comp) m[p] = 0;
  }
  return m;
}
function blur3(m, w, h, x, y) {
  let s = 0, t = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const wt = (dx ? 1 : 2) * (dy ? 1 : 2);
      const nx = x + dx, ny = y + dy;
      t += wt;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[ny * w + nx]) s += wt;
    }
  return s / t;
}

/** Recorta una caja con fondo transparente, borde limpio y contorno tinta. */
function cut(x0, x1, y0, y1) {
  const w = x1 - x0, h = y1 - y0;
  // Fondo = relleno desde los bordes de la caja sobre píxeles del color de fondo.
  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const k = y * w + x;
    if (bg[k] || !isBg(x + x0, y + y0)) return;
    bg[k] = 1;
    stack.push(k);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const k = stack.pop(), x = k % w, y = (k / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  let fg = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) fg[k] = bg[k] ? 0 : 1;
  fg = dropSpecks(dilate(erode(fg, w, h), w, h), w, h, 25);
  const outer = dilate(fg, w, h);
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x, i = px(x + x0, y + y0);
      if (fg[k]) {
        out[k * 4] = data[i]; out[k * 4 + 1] = data[i + 1]; out[k * 4 + 2] = data[i + 2]; out[k * 4 + 3] = 255;
      } else {
        let a = Math.round(255 * blur3(outer, w, h, x, y));
        if (outer[k]) a = Math.max(a, 200);
        out[k * 4] = INK[0]; out[k * 4 + 1] = INK[1]; out[k * 4 + 2] = INK[2]; out[k * 4 + 3] = a;
      }
    }
  return { buf: out, w, h };
}

/** Centro horizontal del cráter: columnas con más píxeles grises en la franja de abajo. */
function craterCenter(f) {
  let sum = 0, n = 0;
  for (let y = Math.floor(f.h * 0.72); y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const k = (y * f.w + x) * 4;
      const r = f.buf[k], g = f.buf[k + 1], b = f.buf[k + 2], a = f.buf[k + 3];
      if (a === 255 && Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 95 && r < 215) { sum += x; n++; }
    }
  return n ? sum / n : f.w / 2;
}
/** Fila más baja con contenido (base del cráter). */
function bottom(f) {
  for (let y = f.h - 1; y >= 0; y--)
    for (let x = 0; x < f.w; x++) if (f.buf[(y * f.w + x) * 4 + 3] > 128) return y;
  return f.h - 1;
}
/** Centro del conejo en el frame 0 de entrar y 4 de salir: lo que no es cráter, a la izquierda. */
function bunnyCenter(f, cx) {
  let sum = 0, n = 0;
  for (let y = 0; y < Math.floor(f.h * 0.6); y++)
    for (let x = 0; x < f.w; x++) if (f.buf[(y * f.w + x) * 4 + 3] === 255 && x < cx) { sum += x; n++; }
  return n ? sum / n : cx;
}

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DEBUG, { recursive: true });

const frames = [];
for (const [name, y0, y1] of ROWS)
  COLS.forEach(([x0, x1], k) => {
    const f = cut(x0, x1, y0, y1);
    f.name = `${name}_${k}`;
    f.cx = craterCenter(f);
    f.by = bottom(f);
    // Quita las filas vacías bajo el cráter: la base queda en la última fila.
    f.h = f.by + 1;
    f.buf = f.buf.subarray(0, f.w * f.h * 4);
    frames.push(f);
  });

// Celda común: el cráter siempre en el centro horizontal y su base abajo.
const left = Math.max(...frames.map((f) => f.cx));
const right = Math.max(...frames.map((f) => f.w - f.cx));
const up = Math.max(...frames.map((f) => f.by));
const half = Math.ceil(Math.max(left, right));
const cellW = Math.round(half * 2 * SCALE), cellH = Math.round((up + 4) * SCALE);

const manifestPath = path.join(OUT, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.burrow = { frameWidth: cellW, frameHeight: cellH };

for (const f of frames) {
  const big = await sharp({ create: { width: half * 2, height: up + 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: f.buf, raw: { width: f.w, height: f.h, channels: 4 }, left: Math.round(half - f.cx), top: up - f.by }])
    .png()
    .toBuffer();
  await sharp(big).resize(cellW, cellH, { kernel: "lanczos3" }).png().toFile(path.join(OUT, `${f.name}.png`));
  const [anim, i] = f.name.split("_");
  (manifest.animations[anim] ??= [])[Number(i)] = `sprites/${f.name}.png`;
}

// Dónde está el conejo respecto al cráter al empezar y al terminar (px, ya escalado),
// para que la transición desde/hacia el conejo normal no dé un salto.
const fin = frames[0], fout = frames[9];
manifest.burrow.bunnyOffsetIn = Math.round((bunnyCenter(fin, fin.cx) - fin.cx) * SCALE);
manifest.burrow.bunnyOffsetOut = Math.round((bunnyCenter(fout, fout.cx) - fout.cx) * SCALE);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

// Hoja de control.
const checker = Buffer.alloc(cellW * 5 * cellH * 2 * 4);
for (let y = 0; y < cellH * 2; y++)
  for (let x = 0; x < cellW * 5; x++) {
    const v = ((x >> 4) + (y >> 4)) % 2 ? 200 : 120, k = (y * cellW * 5 + x) * 4;
    checker[k] = v; checker[k + 1] = v; checker[k + 2] = v + 40; checker[k + 3] = 255;
  }
await sharp(checker, { raw: { width: cellW * 5, height: cellH * 2, channels: 4 } })
  .composite(frames.map((f, i) => ({ input: path.join(OUT, `${f.name}.png`), left: (i % 5) * cellW, top: Math.floor(i / 5) * cellH })))
  .png()
  .toFile(path.join(DEBUG, "burrow.png"));

console.log(`listo: 10 frames de madriguera de ${cellW}x${cellH}`, manifest.burrow);
