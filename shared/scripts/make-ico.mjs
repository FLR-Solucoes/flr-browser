import fs from 'node:fs';
import path from 'node:path';

// Builds a multi-resolution Windows .ico container embedding PNG frames.
const outIco = process.argv[2];
const pngPaths = process.argv.slice(3);

if (!outIco || pngPaths.length === 0) {
  console.error('Usage: node make-ico.mjs <out.ico> <png1> <png2> ...');
  process.exit(1);
}

const frames = pngPaths.map((p) => {
  const buf = fs.readFileSync(p);
  // PNG IHDR width/height are big-endian uint32 at byte offsets 16 and 20
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { buf, width, height };
});

const headerSize = 6;
const dirEntrySize = 16;
let offset = headerSize + dirEntrySize * frames.length;

const header = Buffer.alloc(headerSize);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type = ICO
header.writeUInt16LE(frames.length, 4);

const entries = [];
for (const frame of frames) {
  const entry = Buffer.alloc(dirEntrySize);
  entry.writeUInt8(frame.width >= 256 ? 0 : frame.width, 0);
  entry.writeUInt8(frame.height >= 256 ? 0 : frame.height, 1);
  entry.writeUInt8(0, 2); // color palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(frame.buf.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += frame.buf.length;
  entries.push(entry);
}

fs.mkdirSync(path.dirname(outIco), { recursive: true });
const finalBuf = Buffer.concat([header, ...entries, ...frames.map((f) => f.buf)]);
fs.writeFileSync(outIco, finalBuf);
console.log(`Generated ${outIco} (${finalBuf.length} bytes, ${frames.length} sizes)`);
