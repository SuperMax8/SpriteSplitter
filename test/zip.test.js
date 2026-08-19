import test from "node:test";
import assert from "node:assert/strict";
import { createStoredZip } from "../src/zip.js";

test("creates a ZIP archive containing UTF-8 file names", async () => {
  const archive = createStoredZip([
    { name: "frame_001.png", data: new Uint8Array([1, 2, 3, 4]) },
    { name: "marche_é.png", data: new Uint8Array([5, 6]) }
  ], new Date(2026, 0, 1));
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(bytes.length - 14, true), 2);
  assert.equal(archive.type, "application/zip");
});
