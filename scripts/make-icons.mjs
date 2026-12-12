// Genera los íconos de la app (PNG) sin dependencias externas.
// Uso: node scripts/make-icons.mjs
// Diseño: fondo azul, una línea "escrita a mano" blanca y un resaltado amarillo debajo.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Figuras en coordenadas 0–1 (dentro de la "zona segura" central del ícono).
const wave = Array.from({ length: 200 }, (_, i) => {
  const t = i / 199;
  return [0.24 + t * 0.52, 0.47 + Math.sin(t * Math.PI * 2.2) * 0.075];
});
function distToWave(x, y) {
  let best = Infinity;
  for (let i = 1; i < wave.length; i++) {
    const [ax, ay] = wave[i - 1], [bx, by] = wave[i];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
function inHighlight(x, y) {
  // barra redondeada inclinada un poco
  const cy = 0.66 + (x - 0.5) * 0.04;
  const h = 0.045;
  if (x < 0.22 || x > 0.78) return Math.hypot(x - (x < 0.5 ? 0.22 : 0.78), y - cy) < h;
  return Math.abs(y - cy) < h;
}

const BG = [47, 91, 211];
const INK = [255, 255, 255];
const HL = [255, 214, 92];

function render(size) {
  const rgb = Buffer.alloc(size * size * 3);
  const S = 3; // supermuestreo para bordes suaves
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = (px + (sx + 0.5) / S) / size;
          const y = (py + (sy + 0.5) / S) / size;
          let c = BG;
          if (inHighlight(x, y)) c = HL;
          if (distToWave(x, y) < 0.032) c = INK;
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const i = (py * size + px) * 3;
      rgb[i] = r / (S * S);
      rgb[i + 1] = g / (S * S);
      rgb[i + 2] = b / (S * S);
    }
  }
  return png(size, rgb);
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(new URL(name, OUT), render(size));
  console.log('creado', name);
}
