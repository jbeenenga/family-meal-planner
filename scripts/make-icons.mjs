// Erzeugt die PNG-Icons (Home-Bildschirm) ohne Fremdabhängigkeiten: Terrakotta-Quadrat, heller Teller.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function png(size, full) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size / 2;
  const corner = full ? 0 : size * 0.22;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = y * (size * 4 + 1) + 1 + x * 4;
      const dx = Math.abs(x + 0.5 - r), dy = Math.abs(y + 0.5 - r);
      const ex = Math.max(0, dx - (r - corner)), ey = Math.max(0, dy - (r - corner));
      const inside = ex * ex + ey * ey <= corner * corner;
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r);
      let col = [0xc4, 0x57, 0x2f, 255];
      if (d < size * 0.3) col = [0xf6, 0xef, 0xe4, 255];
      if (d < size * 0.3 && d > size * 0.22) col = [0xc4, 0x57, 0x2f, 255];
      if (d < size * 0.2) col = [0xf6, 0xef, 0xe4, 255];
      if (!inside) col = [0, 0, 0, 0];
      raw.set(col, i);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync('web/public/icon-192.png', png(192, false));
writeFileSync('web/public/icon-512.png', png(512, false));
writeFileSync('web/public/apple-touch-icon.png', png(180, true)); // iOS rundet selbst ab
console.log('Icons geschrieben');
