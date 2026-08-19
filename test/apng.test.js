import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { createApng } from "../src/apng.js";

function readChunks(bytes) {
  const chunks = [];
  let offset = 8;
  while (offset < bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
    const length = view.getUint32(0);
    const name = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
    chunks.push({ name, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += length + 12;
  }
  return chunks;
}

test("creates a lossless two-frame animated PNG", async () => {
  const first = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
  const second = new Uint8Array([0, 0, 255, 255, 0, 0, 0, 0]);
  const blob = await createApng([
    { width: 2, height: 1, data: first },
    { width: 2, height: 1, data: second }
  ], 12);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = readChunks(bytes);
  assert.deepEqual(chunks.map(({ name }) => name), ["IHDR", "acTL", "fcTL", "IDAT", "fcTL", "fdAT", "IEND"]);
  assert.equal(new DataView(chunks[1].data.buffer, chunks[1].data.byteOffset).getUint32(0), 2);
  assert.deepEqual([...inflateSync(chunks[3].data)], [0, ...first]);
  assert.equal(blob.type, "image/png");
});

test("rejects inconsistent animation frame dimensions", async () => {
  await assert.rejects(() => createApng([
    { width: 1, height: 1, data: new Uint8Array(4) },
    { width: 2, height: 1, data: new Uint8Array(8) }
  ]));
});
