// Genera src-tauri/icons/icon.ico a partir de assets/logo.png.
// Los tamaños pequeños van como mapa de bits (BMP 32 bits) y el de 256 como PNG:
// así lo leen bien el Explorador de Windows y los accesos directos (con todos en
// PNG, el icono del escritorio salía en blanco).
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const SRC = "assets/logo.png";
const OUT = "src-tauri/icons/icon.ico";
const BMP_SIZES = [16, 24, 32, 48, 64, 128];
const PNG_SIZE = 256;

const square = (s) => sharp(SRC).resize(s, s, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } });

async function bmpEntry(s) {
  const { data } = await square(s).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(s, 4);
  header.writeInt32LE(s * 2, 8); // alto doble: imagen + máscara
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const src = (y * s + x) * 4;
      const dst = ((s - 1 - y) * s + x) * 4; // filas de abajo arriba, en BGRA
      pixels[dst] = data[src + 2];
      pixels[dst + 1] = data[src + 1];
      pixels[dst + 2] = data[src];
      pixels[dst + 3] = data[src + 3];
    }
  }
  const maskRow = Math.ceil(s / 32) * 4;
  const mask = Buffer.alloc(maskRow * s); // todo 0: la transparencia la da el alfa
  return Buffer.concat([header, pixels, mask]);
}

const entries = [];
for (const s of BMP_SIZES) entries.push({ s, data: await bmpEntry(s) });
entries.push({ s: PNG_SIZE, data: await square(PNG_SIZE).png().toBuffer() });

const dir = Buffer.alloc(6 + 16 * entries.length);
dir.writeUInt16LE(0, 0);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(entries.length, 4);
let offset = dir.length;
entries.forEach((e, i) => {
  const o = 6 + 16 * i;
  dir[o] = e.s >= 256 ? 0 : e.s;
  dir[o + 1] = e.s >= 256 ? 0 : e.s;
  dir.writeUInt16LE(1, o + 4);
  dir.writeUInt16LE(32, o + 6);
  dir.writeUInt32LE(e.data.length, o + 8);
  dir.writeUInt32LE(offset, o + 12);
  offset += e.data.length;
});
writeFileSync(OUT, Buffer.concat([dir, ...entries.map((e) => e.data)]));
console.log(`${OUT}: ${entries.map((e) => e.s).join(", ")}`);
