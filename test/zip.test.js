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
  const archiveText = new TextDecoder().decode(bytes);
  assert.match(archiveText, /frame_001\.png/);
  assert.match(archiveText, /marche_é\.png/);
});

test("preserves animation folders and ordered frame names", async () => {
  const archive = createStoredZip([
    { name: "idle/idle_001.png", data: new Uint8Array([1]) },
    { name: "idle/idle_002.png", data: new Uint8Array([2]) },
    { name: "idle/idle_003.png", data: new Uint8Array([3]) },
    { name: "idle/idle_animated.png", data: new Uint8Array([4]) },
    { name: "idle/animation.json", data: new TextEncoder().encode("{}") }
  ], new Date(2026, 0, 1));
  const archiveText = new TextDecoder().decode(await archive.arrayBuffer());
  for (const name of [
    "idle/idle_001.png",
    "idle/idle_002.png",
    "idle/idle_003.png",
    "idle/idle_animated.png",
    "idle/animation.json"
  ]) assert.match(archiveText, new RegExp(name.replace(".", "\\.")));
});
