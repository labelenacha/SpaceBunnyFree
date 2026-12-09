// Recorta assets/spritesheet.webp en frames individuales con fondo transparente.
// Uso: npm run sprites
//
// Cómo funciona:
// 1. Marca como "contenido" los píxeles que no son casi negros.
// 2. Agrupa el contenido en componentes conectadas (con una pequeña dilatación
//    para unir destellos, estrellas, etc. al conejo).
// 3. Descarta etiquetas de texto y esquinas de la cuadrícula (son bajas o pequeñas).
// 4. Ordena los frames por fila y por x, y les asigna la animación según la hoja.
// 5. Quita el fondo con un relleno desde los bordes de cada recorte, para que los
//    contornos oscuros dentro del conejo no se vuelvan transparentes.
//    Luego limpia el borde: apertura morfológica (quita puntitos), elimina
//    huecos negros cerrados y dibuja un contorno uniforme color tinta con
//    antialias, en lugar del borde punteado que deja la compresión.
// 6. Coloca cada frame en una celda del mismo tamaño, centrado y con los pies abajo.

import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const SRC = "assets/spritesheet.webp";
const OUT = "public/sprites";
const DEBUG = "tools/debug";

// Orden de la hoja, fila por fila, de izquierda a derecha.
const LAYOUT = [
  [["idle", 3], ["walk", 4]],
  [["jump", 3], ["fall", 2], ["jetpack", 3]],
  [["attack", 3], ["hit", 2], ["death", 2]],
  [["climb", 2], ["crouch", 2], ["celebrate", 3]],
];

const CONTENT_T = 40; // brillo mínimo para contar como contenido
const BG_T = 45; // brillo máximo para que el relleno lo considere fondo (incluye el halo oscuro)
const DILATE = 4; // radio de unión de componentes
const MIN_SIZE = 50; // ancho y alto mínimos de un frame
const PAD = 4;

// Un enfoque suave compensa lo borroso del original.
const { data, info } = await sharp(SRC).sharpen({ sigma: 0.7, m1: 0.6, m2: 1.2 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const lum = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);

// 1-2. Máscara de contenido dilatada y componentes conectadas.
const content = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) content[i] = lum(i) > CONTENT_T ? 1 : 0;

const dil = new Uint8Array(W * H);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    if (!content[y * W + x]) continue;
    for (let dy = -DILATE; dy <= DILATE; dy++)
      for (let dx = -DILATE; dx <= DILATE; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H) dil[ny * W + nx] = 1;
      }
  }

const label = new Int32Array(W * H);
const comps = [];
for (let s = 0; s < W * H; s++) {
  if (!dil[s] || label[s]) continue;
  const id = comps.length + 1;
  const c = { x0: W, y0: H, x1: 0, y1: 0, n: 0 };
  const stack = [s];
  label[s] = id;
  while (stack.length) {
    const p = stack.pop();
    const x = p % W, y = (p / W) | 0;
    if (content[p]) {
      c.n++;
      if (x < c.x0) c.x0 = x;
      if (y < c.y0) c.y0 = y;
      if (x > c.x1) c.x1 = x;
      if (y > c.y1) c.y1 = y;
    }
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (dil[q] && !label[q]) {
          label[q] = id;
          stack.push(q);
        }
      }
  }
  comps.push(c);
}

// 3. Solo componentes grandes (frames).
let frames = comps.filter((c) => c.n > 0 && c.x1 - c.x0 >= MIN_SIZE && c.y1 - c.y0 >= MIN_SIZE);

// 4. Agrupar en filas por centro vertical.
frames.sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
const rows = [];
for (const f of frames) {
  const cy = (f.y0 + f.y1) / 2;
  const row = rows.find((r) => Math.abs(r.cy - cy) < 60);
  if (row) row.items.push(f);
  else rows.push({ cy, items: [f] });
}
rows.forEach((r) => r.items.sort((a, b) => a.x0 - b.x0));

const expected = LAYOUT.map((r) => r.reduce((s, [, n]) => s + n, 0));
const got = rows.map((r) => r.items.length);
console.log("frames por fila:", got, "esperados:", expected);
if (JSON.stringify(got) !== JSON.stringify(expected)) {
  console.error("La cantidad de frames no coincide con LAYOUT. Revisa los umbrales.");
  process.exit(1);
}

// 5. Recorte con fondo transparente (relleno desde los bordes).
function cutFrame(f) {
  const x0 = Math.max(0, f.x0 - PAD), y0 = Math.max(0, f.y0 - PAD);
  const x1 = Math.min(W - 1, f.x1 + PAD), y1 = Math.min(H - 1, f.y1 + PAD);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const out = Buffer.alloc(w * h * 4);
  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const k = y * w + x;
    if (bg[k]) return;
    if (lum((y + y0) * W + (x + x0)) > BG_T) return;
    bg[k] = 1;
    stack.push(k);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const k = stack.pop();
    const x = k % w, y = (k / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  // Huecos cerrados de fondo negro puro (p. ej. entre los peldaños de la
  // escalera): el relleno desde los bordes no llega, así que se buscan aparte.
  holes(bg, w, h, (x, y) => lum((y + y0) * W + (x + x0)) < 16, 30);

  // Máscara del conejo: lo que no es fondo y pertenece a este frame.
  let fg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      fg[k] = !bg[k] && label[(y + y0) * W + (x + x0)] === f.id ? 1 : 0;
    }
  // Apertura morfológica (erosión + dilatación): quita puntitos sueltos y
  // pelusas de 1 px que dejaba la compresión del original.
  fg = dilate(erode(fg, w, h), w, h);
  fg = dropSpecks(fg, w, h, 12);

  // Contorno uniforme de 1 px color tinta alrededor de la máscara, con borde
  // antialias (alfa difuminado). Así el borde es limpio en vez de punteado.
  const outer = dilate(fg, w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const gi = (y + y0) * W + (x + x0);
      let a;
      if (fg[k]) {
        a = 255;
        out[k * 4] = data[gi * 4];
        out[k * 4 + 1] = data[gi * 4 + 1];
        out[k * 4 + 2] = data[gi * 4 + 2];
      } else {
        a = Math.round(255 * blur3(outer, w, h, x, y));
        if (outer[k]) a = Math.max(a, 200);
        out[k * 4] = INK[0];
        out[k * 4 + 1] = INK[1];
        out[k * 4 + 2] = INK[2];
      }
      out[k * 4 + 3] = a;
    }
  return { buf: out, w, h };
}

const INK = [26, 24, 56]; // azul tinta del contorno original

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
function holes(bg, w, h, isDark, minArea) {
  const seen = new Uint8Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (bg[s] || seen[s] || !isDark(s % w, (s / w) | 0)) continue;
    const comp = [s];
    seen[s] = 1;
    for (let i = 0; i < comp.length; i++) {
      const p = comp[i], x = p % w, y = (p / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (!bg[q] && !seen[q] && isDark(nx, ny)) { seen[q] = 1; comp.push(q); }
      }
    }
    if (comp.length >= minArea) for (const p of comp) bg[p] = 1;
  }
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
// Desenfoque 3x3 (pesos 1-2-1) de una máscara binaria, en [0, 1].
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

// Guardar el id de componente de cada frame para filtrar vecinos.
for (const f of frames) {
  for (let y = f.y0; y <= f.y1 && f.id === undefined; y++)
    for (let x = f.x0; x <= f.x1; x++) {
      const gi = y * W + x;
      if (content[gi]) { f.id = label[gi]; break; }
    }
}

// 6. Celdas del mismo tamaño.
const cut = [];
rows.forEach((r, ri) => {
  let i = 0;
  for (const [name, n] of LAYOUT[ri])
    for (let k = 0; k < n; k++) cut.push({ name, k, ...cutFrame(r.items[i++]) });
});
const cellW = Math.max(...cut.map((c) => c.w)) + 8;
const cellH = Math.max(...cut.map((c) => c.h)) + 8;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DEBUG, { recursive: true });

const manifest = { frameWidth: cellW, frameHeight: cellH, animations: {} };
for (const c of cut) {
  const file = `${c.name}_${c.k}.png`;
  await sharp({ create: { width: cellW, height: cellH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: c.buf, raw: { width: c.w, height: c.h, channels: 4 }, left: Math.round((cellW - c.w) / 2), top: cellH - c.h - 4 }])
    .png()
    .toFile(path.join(OUT, file));
  (manifest.animations[c.name] ??= []).push(`sprites/${file}`);
}
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));

// Hoja de control sobre fondo de cuadros para revisar el recorte.
const cols = 8, rowsN = Math.ceil(cut.length / cols);
const checker = Buffer.alloc(cellW * cols * cellH * rowsN * 4);
for (let y = 0; y < cellH * rowsN; y++)
  for (let x = 0; x < cellW * cols; x++) {
    const v = ((x >> 4) + (y >> 4)) % 2 ? 200 : 120;
    const k = (y * cellW * cols + x) * 4;
    checker[k] = v; checker[k + 1] = v; checker[k + 2] = v + 40; checker[k + 3] = 255;
  }
await sharp(checker, { raw: { width: cellW * cols, height: cellH * rowsN, channels: 4 } })
  .composite(cut.map((c, i) => ({ input: path.join(OUT, `${c.name}_${c.k}.png`), left: (i % cols) * cellW, top: Math.floor(i / cols) * cellH })))
  .png()
  .toFile(path.join(DEBUG, "contact.png"));

// Fuente para el icono de la app (cuadrada).
const side = Math.max(cellW, cellH);
await sharp({ create: { width: side, height: side, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: path.join(OUT, "idle_0.png"), left: Math.round((side - cellW) / 2), top: Math.round((side - cellH) / 2) }])
  .resize(1024, 1024)
  .png()
  .toFile("assets/icon-source.png");

console.log(`listo: ${cut.length} frames de ${cellW}x${cellH} en ${OUT}`);
