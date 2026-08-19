import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateCenteredLayout,
  calculateUniformLayout,
  detectFrames,
  inferBackgroundColor,
  isBackgroundPixel,
  isBorderArtifact,
  mergeNearbyBoxes
} from "../src/sprite-core.js";

function makeImage(width, height, color = [255, 255, 255, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset);
  return data;
}

function fill(data, width, x, y, boxWidth, boxHeight, color) {
  for (let row = y; row < y + boxHeight; row += 1) {
    for (let column = x; column < x + boxWidth; column += 1) {
      data.set(color, (row * width + column) * 4);
    }
  }
}

test("infers the most common border color", () => {
  const data = makeImage(5, 5);
  fill(data, 5, 1, 1, 3, 3, [0, 0, 0, 255]);
  assert.deepEqual(inferBackgroundColor(data, 5, 5), { r: 255, g: 255, b: 255, a: 255 });
});

test("looks past a one-pixel border when inferring the background", () => {
  const width = 40;
  const height = 32;
  const data = makeImage(width, height, [20, 70, 240, 255]);
  fill(data, width, 0, 0, width, 1, [0, 0, 0, 255]);
  fill(data, width, 0, height - 1, width, 1, [0, 0, 0, 255]);
  fill(data, width, 0, 0, 1, height, [0, 0, 0, 255]);
  fill(data, width, width - 1, 0, 1, height, [0, 0, 0, 255]);
  assert.deepEqual(inferBackgroundColor(data, width, height), { r: 20, g: 70, b: 240, a: 255 });
});

test("detects and orders disconnected frames", () => {
  const data = makeImage(12, 6);
  fill(data, 12, 7, 1, 3, 3, [10, 20, 30, 255]);
  fill(data, 12, 1, 1, 2, 4, [10, 20, 30, 255]);
  const frames = detectFrames(data, 12, 6, {
    background: { r: 255, g: 255, b: 255, a: 255 },
    tolerance: 0,
    minArea: 1,
    mergeGap: 0
  });
  assert.deepEqual(frames.map(({ x, y, width, height }) => ({ x, y, width, height })), [
    { x: 1, y: 1, width: 2, height: 4 },
    { x: 7, y: 1, width: 3, height: 3 }
  ]);
});

test("detects opaque sprites on a transparent background regardless of hidden RGB", () => {
  const data = makeImage(8, 6, [180, 90, 40, 0]);
  fill(data, 8, 2, 1, 3, 4, [230, 40, 90, 255]);
  const frames = detectFrames(data, 8, 6, {
    background: { r: 180, g: 90, b: 40, a: 0 },
    tolerance: 24,
    minArea: 1,
    mergeGap: 0
  });
  assert.deepEqual(frames.map(({ x, y, width, height }) => ({ x, y, width, height })), [
    { x: 2, y: 1, width: 3, height: 4 }
  ]);
});

test("uses RGB tolerance for an opaque selected background", () => {
  assert.equal(isBackgroundPixel(248, 250, 247, 120, { r: 255, g: 255, b: 255, a: 255 }, 8), true);
  assert.equal(isBackgroundPixel(220, 220, 220, 255, { r: 255, g: 255, b: 255, a: 255 }, 8), false);
  assert.equal(isBackgroundPixel(255, 0, 255, 0, { r: 255, g: 255, b: 255, a: 255 }, 0), true);
});

test("removes a sparse frame around the whole sheet", () => {
  const width = 40;
  const height = 32;
  const data = makeImage(width, height, [20, 70, 240, 255]);
  fill(data, width, 0, 0, width, 1, [0, 0, 0, 255]);
  fill(data, width, 0, height - 1, width, 1, [0, 0, 0, 255]);
  fill(data, width, 0, 0, 1, height, [0, 0, 0, 255]);
  fill(data, width, width - 1, 0, 1, height, [0, 0, 0, 255]);
  fill(data, width, 10, 8, 6, 9, [230, 40, 90, 255]);
  const frames = detectFrames(data, width, height, {
    background: { r: 20, g: 70, b: 240, a: 255 },
    tolerance: 0,
    minArea: 1,
    mergeGap: 0
  });
  assert.deepEqual(frames.map(({ x, y, width: frameWidth, height: frameHeight }) => ({
    x, y, width: frameWidth, height: frameHeight
  })), [{ x: 10, y: 8, width: 6, height: 9 }]);
  assert.equal(isBorderArtifact({ x: 0, y: 0, width, height, area: width * 2 + height * 2 - 4 }, width, height), true);
});

test("merges nearby sprite parts", () => {
  const boxes = mergeNearbyBoxes([
    { x: 1, y: 1, width: 2, height: 2, area: 4 },
    { x: 4, y: 1, width: 2, height: 2, area: 4 }
  ], 1);
  assert.equal(boxes.length, 1);
  assert.deepEqual({ x: boxes[0].x, y: boxes[0].y, width: boxes[0].width, height: boxes[0].height },
    { x: 1, y: 1, width: 5, height: 2 });
});

test("centers a custom anchor and creates a uniform layout", () => {
  const left = { x: 10, y: 10, width: 8, height: 6, anchorX: 12, anchorY: 13 };
  const right = { x: 20, y: 10, width: 4, height: 10, anchorX: 22, anchorY: 12 };
  assert.deepEqual(calculateCenteredLayout(left), {
    halfWidth: 6,
    halfHeight: 3,
    width: 12,
    height: 6,
    drawX: 4,
    drawY: 0
  });
  assert.deepEqual(calculateUniformLayout([left, right]), {
    halfWidth: 6,
    halfHeight: 8,
    width: 12,
    height: 16
  });
});
