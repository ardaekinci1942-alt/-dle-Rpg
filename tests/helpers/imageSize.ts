/** Reads a PNG's dimensions from its IHDR chunk, without a decoder. */
import { readFileSync } from 'node:fs';

export function imageSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  const signature = buf.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') throw new Error(`${path} is not a PNG`);
  // IHDR is always the first chunk: 8 signature + 4 length + 4 type, then w/h.
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
