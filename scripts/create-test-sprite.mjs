import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { resolve } from "node:path";

const width = 160;
const height = 96;
const pixels = Buffer.alloc((width * 4 + 1) * height);

for (let y = 0; y < height; y += 1) {
  const rowOffset = y * (width * 4 + 1);
  pixels[rowOffset] = 0;
  for (let x = 0; x < width; x += 1) {
    const offset = rowOffset + 1 + x * 4;
    pixels.set([39, 44, 52, 255], offset);
  }
}

function fillRect(x, y, rectWidth, rectHeight, color) {
  for (let row = y; row < y + rectHeight; row += 1) {
    for (let column = x; column < x + rectWidth; column += 1) {
      const offset = row * (width * 4 + 1) + 1 + column * 4;
      pixels.set(color, offset);
    }
  }
}

fillRect(14, 18, 24, 42, [232, 255, 101, 255]);
fillRect(8, 44, 36, 10, [232, 255, 101, 255]);
fillRect(66, 12, 34, 48, [101, 214, 255, 255]);
fillRect(60, 22, 46, 18, [101, 214, 255, 255]);
fillRect(124, 24, 22, 36, [255, 104, 116, 255]);
fillRect(118, 28, 34, 12, [255, 104, 116, 255]);

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header.set([8, 6, 0, 0, 0], 8);

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", header),
  chunk("IDAT", deflateSync(pixels)),
  chunk("IEND", Buffer.alloc(0))
]);

writeFileSync(resolve("test", "test-sprite.png"), png);
