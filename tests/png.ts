/**
 * The smallest PNG reader that can answer "did this gradient keep its levels".
 *
 * Node has no image decoder and the project has no image dependency, but an
 * 8-bit palette PNG is a zlib stream of filtered palette indices, which is
 * about forty lines to unpick. Worth it: the meadows sky shipped with six
 * levels down a gradient that went in with 112, and nothing could see it -
 * the file was the right size, the right dimensions, and carried a full
 * 255-entry palette. The entries were simply all spent on the clouds.
 */
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

export interface PalettePng {
  width: number;
  height: number;
  /** The pixel's colour as "r,g,b" - a key, for counting distinct levels. */
  at(x: number, y: number): string;
}

export function readPalettePng(path: string): PalettePng | null {
  const buf = readFileSync(path);
  let i = 8, width = 0, height = 0, depth = 0, colour = -1;
  let plte: Buffer | null = null;
  const idat: Buffer[] = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('ascii', i + 4, i + 8);
    const body = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colour = body[9];
    } else if (type === 'PLTE') plte = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (colour !== 3 || depth !== 8 || !plte) return null;

  const raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(width * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const line = raw.subarray(p, p + width);
    p += width;
    const out = px.subarray(y * width, (y + 1) * width);
    const prev = y ? px.subarray((y - 1) * width, y * width) : null;
    for (let x = 0; x < width; x++) {
      const a = x ? out[x - 1] : 0;
      const b = prev ? prev[x] : 0;
      const c = x && prev ? prev[x - 1] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = v & 0xff;
    }
  }
  const pal = plte;
  return {
    width,
    height,
    at(x: number, y: number) {
      const k = px[y * width + x] * 3;
      return `${pal[k]},${pal[k + 1]},${pal[k + 2]}`;
    },
  };
}
