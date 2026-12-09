// Recorta assets/burrow.png (madriguera, 50 frames en una cuadrícula de 10x5)
// en frames con fondo transparente, alineados para que el cráter quede quieto
// y escalados para que el conejo mida lo mismo que en la hoja principal.
// Uso: npm run sprites:burrow
//
// Frames (numerados como en la hoja, 1..50):
//   1-10 acercarse, 11-20 lanzarse y entrar, 21-28 bajo tierra / escondido,
//   29-40 asomarse y salir, 41-50 saltar afuera, aterrizar y celebrar.

import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

// Hoja escalada 4x con Real-ESRGAN (realesrgan-x4plus-anime) desde assets/burrow.png:
// los frames ahora se reducen en vez de ampliarse, así salen nítidos.
const UP = 4;
const SRC = "assets/burrow@4x.png";
const OUT = "public/sprites";
const DEBUG = "tools/debug";

// Cuadrícula medida en la hoja (bordes de las esquinas de cada celda).
const COL_L = [41, 168, 295, 423, 550, 677, 803, 930, 1057, 1184].map((v) => v * UP);
const COL_R = [158, 285, 412, 539, 666, 793, 920, 1047, 1174, 1301].map((v) => v * UP);
const ROW_T = [97, 233, 369, 505, 641].map((v) => v * UP);
const ROW_B = [193, 329, 464, 600, 736].map((v) => v * UP);
const INSET = 3 * UP; // px hacia dentro para no tocar las esquinas

const BG = [14, 18, 26];
const BG_DIST = 20; // fondo "puro"
const GLOW_DIST = 60; // hasta aquí puede llegar el resplandor cian del portal
const INK = [26, 24, 56];

const { data, info } = await sharp(SRC).raw().toBuffer({ resolveWithObject: true });
const W = info.width, C = info.channels;
const px = (x, y) => (y * W + x) * C;
const bgDist = (i) => Math.max(Math.abs(data[i] - BG[0]), Math.abs(data[i + 1] - BG[1]), Math.abs(data[i + 2] - BG[2]));
// Resplandor: oscuro y azul verdoso (no el azul tinta de los contornos).
const isGlow = (i) => bgDist(i) < GLOW_DIST && data[i + 2] > data[i] + 15 && data[i + 1] > data[i] + 6;
const isBg = (x, y) => {
  const i = px(x, y);
  return bgDist(i) < BG_DIST || isGlow(i);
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
/** Componentes conectadas de una máscara: [{pixels, x0, y0, x1, y1}]. */
function components(m, w, h) {
  const seen = new Uint8Array(w * h), out = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const c = { pixels: [s], x0: w, y0: h, x1: 0, y1: 0 };
    seen[s] = 1;
    for (let i = 0; i < c.pixels.length; i++) {
      const p = c.pixels[i], x = p % w, y = (p / w) | 0;
      c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (m[q] && !seen[q]) { seen[q] = 1; c.pixels.push(q); }
      }
    }
    out.push(c);
  }
  return out;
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

/** Recorta una celda: fondo transparente, sin el número de frame, contorno tinta limpio. */
function cut(x0, x1, y0, y1) {
  const w = x1 - x0, h = y1 - y0;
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
  // Puntitos sueltos fuera; el número de la esquina superior izquierda, fuera.
  for (const c of components(fg, w, h))
    if (c.pixels.length < 6 * UP * UP || (c.x1 < 24 * UP && c.y1 < 20 * UP)) for (const p of c.pixels) fg[p] = 0;
  // Contorno tinta de ~1 px de la hoja original (UP px aquí).
  let outer = fg;
  for (let n = 0; n < UP; n++) outer = dilate(outer, w, h);
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x, i = px(x + x0, y + y0);
      if (fg[k]) {
        out[k * 4] = data[i]; out[k * 4 + 1] = data[i + 1]; out[k * 4 + 2] = data[i + 2]; out[k * 4 + 3] = 255;
      } else if (outer[k] || !isGlow(i)) {
        let a = Math.round(255 * blur3(outer, w, h, x, y));
        if (outer[k]) a = Math.max(a, 170);
        out[k * 4] = INK[0]; out[k * 4 + 1] = INK[1]; out[k * 4 + 2] = INK[2]; out[k * 4 + 3] = a;
      } else {
        // Resplandor semitransparente: se "despega" del fondo oscuro de la hoja.
        const a = Math.min(0.85, Math.max(0, (bgDist(i) - BG_DIST * 0.6) / 50));
        for (let c = 0; c < 3; c++)
          out[k * 4 + c] = a > 0 ? Math.min(255, Math.max(0, Math.round((data[i + c] - BG[c] * (1 - a)) / a))) : 0;
        out[k * 4 + 3] = Math.round(a * 255);
      }
    }
  return { buf: out, w, h, fg };
}

const isCraterGray = (f, k) => {
  const r = f.buf[k * 4], g = f.buf[k * 4 + 1], b = f.buf[k * 4 + 2];
  return f.buf[k * 4 + 3] === 255 && Math.abs(r - g) < 14 && Math.abs(g - b) < 18 && r > 70 && r < 190;
};
/**
 * Centro horizontal del cráter. Primero busca el agujero oscuro (una mancha
 * grande gris azulada; se erosiona para descartar los contornos finos, que
 * tienen un color parecido). Si no lo encuentra (portal iluminado), usa el
 * tramo de columnas más ancho con gris en la franja de abajo.
 */
function craterCenter(f) {
  // La base del cráter es de lo más bajo del frame. En las últimas filas puede
  // haber también los pies del conejo: se queda con el tramo más ancho.
  const by = bottom(f);
  const col = new Array(f.w).fill(false);
  for (let y = by - 5 * UP; y <= by; y++)
    for (let x = 0; x < f.w; x++) if (f.fg[y * f.w + x]) col[x] = true;
  let best = [0, 0], start = -1, gap = 0;
  for (let x = 0; x <= f.w; x++) {
    if (x < f.w && col[x]) { if (start < 0) start = x; gap = 0; continue; }
    if (start >= 0 && ++gap > 3 * UP) {
      const end = x - gap + 1;
      if (end - start > best[1] - best[0]) best = [start, end];
      start = -1; gap = 0;
    }
  }
  if (start >= 0 && f.w - start > best[1] - best[0]) best = [start, f.w];
  if (best[1] > best[0]) return (best[0] + best[1]) / 2;
  let hole = new Uint8Array(f.w * f.h);
  for (let y = Math.floor(f.h * 0.55); y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const k = y * f.w + x, r = f.buf[k * 4], g = f.buf[k * 4 + 1], b = f.buf[k * 4 + 2];
      hole[k] = f.buf[k * 4 + 3] === 255 && r >= 30 && r <= 90 && Math.abs(r - g) < 12 && b - r >= 12 && b - r <= 34 ? 1 : 0;
    }
  for (let n = 0; n < 2 * UP; n++) hole = erode(hole, f.w, f.h);
  const big = components(hole, f.w, f.h).sort((a, b) => b.pixels.length - a.pixels.length)[0];
  if (big && big.pixels.length >= 40 * UP * UP) return (big.x0 + big.x1) / 2;
  return craterByColumns(f);
}
function craterByColumns(f) {
  const col = new Array(f.w).fill(0);
  for (let y = Math.floor(f.h * 0.75); y < f.h; y++)
    for (let x = 0; x < f.w; x++) if (isCraterGray(f, y * f.w + x)) col[x]++;
  let best = [0, 0], start = -1;
  for (let x = 0; x <= f.w; x++) {
    const on = x < f.w && col[x] >= 2 * UP;
    if (on && start < 0) start = x;
    if (!on && start >= 0) { if (x - start > best[1] - best[0]) best = [start, x]; start = -1; }
  }
  return (best[0] + best[1]) / 2;
}
function bottom(f) {
  for (let y = f.h - 1; y >= 0; y--)
    for (let x = 0; x < f.w; x++) if (f.fg[y * f.w + x]) return y;
  return f.h - 1;
}
/** Caja del conejo cuando está fuera del cráter (side -1 izquierda, 1 derecha): centro x y alto. */
function bunnyBox(f, side) {
  let x0 = f.w, x1 = 0, y0 = f.h, y1 = 0;
  // En el primer y el último frame el cráter mide ~35 px (de la hoja original) de medio ancho: lo que queda más allá es el conejo.
  const a = side < 0 ? 0 : Math.ceil(f.cx + 38 * UP), b = side < 0 ? Math.floor(f.cx - 38 * UP) : f.w;
  for (let y = 0; y < f.h; y++)
    for (let x = a; x < b; x++)
      if (f.fg[y * f.w + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { cx: (x0 + x1) / 2, height: y1 - y0 + 1 };
}

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DEBUG, { recursive: true });

const frames = [];
for (let r = 0; r < 5; r++)
  for (let c = 0; c < 10; c++) {
    const f = cut(COL_L[c] + INSET, COL_R[c] - INSET, ROW_T[r] + INSET, ROW_B[r] - INSET);
    f.cx = craterCenter(f);
    f.by = bottom(f);
    frames.push(f);
    if (process.env.DEBUG_CX) console.log(frames.length, Math.round(f.cx), f.w);
  }

// Escala: el conejo de pie del frame 1 debe medir lo mismo que idle_0.
const manifestPath = path.join(OUT, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const idle = await sharp(path.join(OUT, "idle_0.png")).raw().toBuffer({ resolveWithObject: true });
let iy0 = idle.info.height, iy1 = 0;
for (let y = 0; y < idle.info.height; y++)
  for (let x = 0; x < idle.info.width; x++)
    if (idle.data[(y * idle.info.width + x) * 4 + 3] > 128) { iy0 = Math.min(iy0, y); iy1 = Math.max(iy1, y); }
const first = bunnyBox(frames[0], -1), last = bunnyBox(frames[49], 1);
const SCALE = (iy1 - iy0 + 1) / first.height;

// Celda común: cráter centrado en x y con su base en la última fila.
const half = Math.ceil(Math.max(...frames.map((f) => Math.max(f.cx, f.w - f.cx))));
const up = Math.max(...frames.map((f) => f.by)) + 1;
const cellW = Math.round(half * 2 * SCALE), cellH = Math.round(up * SCALE);

// Fuera los frames de la madriguera anterior.
for (const k of Object.keys(manifest.animations)) if (k.startsWith("burrow")) delete manifest.animations[k];
for (const file of fs.readdirSync(OUT)) if (file.startsWith("burrow")) fs.rmSync(path.join(OUT, file));

manifest.animations.burrow = [];
for (const [i, f] of frames.entries()) {
  const big = await sharp({ create: { width: half * 2, height: up, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: f.buf.subarray(0, f.w * (f.by + 1) * 4), raw: { width: f.w, height: f.by + 1, channels: 4 }, left: Math.round(half - f.cx), top: up - (f.by + 1) }])
    .png()
    .toBuffer();
  const file = `burrow_${i}.png`;
  await sharp(big).resize(cellW, cellH, { kernel: "lanczos3" }).sharpen({ sigma: 0.5 }).png().toFile(path.join(OUT, file));
  manifest.animations.burrow.push(`sprites/${file}`);
}
manifest.burrow = {
  frameWidth: cellW,
  frameHeight: cellH,
  // Dónde está el conejo respecto al cráter en el primer y el último frame (px escalados).
  bunnyOffsetIn: Math.round((first.cx - frames[0].cx) * SCALE),
  bunnyOffsetOut: Math.round((last.cx - frames[49].cx) * SCALE),
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

// Hoja de control 10x5.
const checker = Buffer.alloc(cellW * 10 * cellH * 5 * 4);
for (let y = 0; y < cellH * 5; y++)
  for (let x = 0; x < cellW * 10; x++) {
    const v = ((x >> 4) + (y >> 4)) % 2 ? 200 : 120, k = (y * cellW * 10 + x) * 4;
    checker[k] = v; checker[k + 1] = v; checker[k + 2] = v + 40; checker[k + 3] = 255;
  }
await sharp(checker, { raw: { width: cellW * 10, height: cellH * 5, channels: 4 } })
  .composite(frames.map((_, i) => ({ input: path.join(OUT, `burrow_${i}.png`), left: (i % 10) * cellW, top: Math.floor(i / 10) * cellH })))
  .png()
  .toFile(path.join(DEBUG, "burrow.png"));

console.log(`listo: 50 frames de madriguera de ${cellW}x${cellH} (escala ${SCALE.toFixed(2)})`, manifest.burrow);
