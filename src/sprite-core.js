export function colorDistanceSquared(red, green, blue, alpha, background) {
  const redDelta = red - background.r;
  const greenDelta = green - background.g;
  const blueDelta = blue - background.b;
  return redDelta * redDelta + greenDelta * greenDelta + blueDelta * blueDelta;
}

export function isBackgroundPixel(red, green, blue, alpha, background, tolerance) {
  if (alpha === 0) return true;
  if (background.a === 0) return alpha <= tolerance;
  const threshold = tolerance * tolerance * 3;
  return colorDistanceSquared(red, green, blue, alpha, background) <= threshold;
}

export function inferBackgroundColor(data, width, height) {
  const counts = new Map();
  const sample = (x, y) => {
    const offset = (y * width + x) * 4;
    const quantized = [
      data[offset] >> 3,
      data[offset + 1] >> 3,
      data[offset + 2] >> 3,
      data[offset + 3] >> 3
    ];
    const key = quantized.join(":");
    const entry = counts.get(key) ?? { count: 0, r: 0, g: 0, b: 0, a: 0 };
    entry.count += 1;
    entry.r += data[offset];
    entry.g += data[offset + 1];
    entry.b += data[offset + 2];
    entry.a += data[offset + 3];
    counts.set(key, entry);
  };

  const minimumDimension = Math.min(width, height);
  const depths = [0];
  if (minimumDimension >= 8) depths.push(1);
  if (minimumDimension >= 12) depths.push(2);
  if (minimumDimension >= 24) depths.push(4);
  if (minimumDimension >= 48) depths.push(7);

  for (const depth of depths) {
    const left = depth;
    const top = depth;
    const right = width - depth - 1;
    const bottom = height - depth - 1;
    if (left > right || top > bottom) continue;
    for (let x = left; x <= right; x += 1) {
      sample(x, top);
      if (bottom !== top) sample(x, bottom);
    }
    for (let y = top + 1; y < bottom; y += 1) {
      sample(left, y);
      if (right !== left) sample(right, y);
    }
  }

  const best = [...counts.values()].sort((left, right) => right.count - left.count)[0];
  if (!best) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: Math.round(best.r / best.count),
    g: Math.round(best.g / best.count),
    b: Math.round(best.b / best.count),
    a: Math.round(best.a / best.count)
  };
}

export function buildForegroundMask(data, width, height, background, tolerance) {
  const mask = new Uint8Array(width * height);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    mask[pixel] = isBackgroundPixel(
      data[offset],
      data[offset + 1],
      data[offset + 2],
      data[offset + 3],
      background,
      tolerance
    ) ? 0 : 1;
  }
  return mask;
}

export function findConnectedComponents(mask, width, height, minArea = 1) {
  const visited = new Uint8Array(mask.length);
  const components = [];
  const stack = [];

  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue;
    visited[start] = 1;
    stack.push(start);
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let area = 0;

    while (stack.length) {
      const pixel = stack.pop();
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      area += 1;

      for (let yOffset = -1; yOffset <= 1; yOffset += 1) {
        for (let xOffset = -1; xOffset <= 1; xOffset += 1) {
          if (xOffset === 0 && yOffset === 0) continue;
          const nextX = x + xOffset;
          const nextY = y + yOffset;
          if (nextX < 0 || nextY < 0 || nextX >= width || nextY >= height) continue;
          const next = nextY * width + nextX;
          if (!mask[next] || visited[next]) continue;
          visited[next] = 1;
          stack.push(next);
        }
      }
    }

    if (area >= minArea) {
      components.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, area });
    }
  }
  return components;
}

function boxesAreClose(left, right, gap) {
  return left.x <= right.x + right.width + gap
    && left.x + left.width + gap >= right.x
    && left.y <= right.y + right.height + gap
    && left.y + left.height + gap >= right.y;
}

function unionBoxes(left, right) {
  const x = Math.min(left.x, right.x);
  const y = Math.min(left.y, right.y);
  const rightEdge = Math.max(left.x + left.width, right.x + right.width);
  const bottomEdge = Math.max(left.y + left.height, right.y + right.height);
  return {
    x,
    y,
    width: rightEdge - x,
    height: bottomEdge - y,
    area: (left.area ?? left.width * left.height) + (right.area ?? right.width * right.height)
  };
}

export function mergeNearbyBoxes(boxes, gap) {
  const merged = boxes.map((box) => ({ ...box }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let leftIndex = 0; leftIndex < merged.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < merged.length; rightIndex += 1) {
        if (!boxesAreClose(merged[leftIndex], merged[rightIndex], gap)) continue;
        merged[leftIndex] = unionBoxes(merged[leftIndex], merged[rightIndex]);
        merged.splice(rightIndex, 1);
        changed = true;
        break outer;
      }
    }
  }
  return merged;
}

export function isBorderArtifact(box, imageWidth, imageHeight) {
  const touchesLeft = box.x === 0;
  const touchesTop = box.y === 0;
  const touchesRight = box.x + box.width === imageWidth;
  const touchesBottom = box.y + box.height === imageHeight;
  const touchedEdges = [touchesLeft, touchesTop, touchesRight, touchesBottom].filter(Boolean).length;
  if (!touchedEdges) return false;

  const horizontalEdge = (touchesTop || touchesBottom)
    && box.width >= imageWidth * 0.8
    && box.height <= Math.max(4, imageHeight * 0.02);
  const verticalEdge = (touchesLeft || touchesRight)
    && box.height >= imageHeight * 0.8
    && box.width <= Math.max(4, imageWidth * 0.02);
  if (horizontalEdge || verticalEdge) return true;

  const boxArea = box.width * box.height;
  const fillRatio = boxArea ? box.area / boxArea : 0;
  const coversMostWidth = box.width >= imageWidth * 0.8;
  const coversMostHeight = box.height >= imageHeight * 0.8;
  return touchedEdges >= 2 && coversMostWidth && coversMostHeight && fillRatio < 0.25;
}

export function sortBoxesReadingOrder(boxes) {
  if (boxes.length < 2) return boxes;
  const medianHeight = [...boxes].sort((left, right) => left.height - right.height)[Math.floor(boxes.length / 2)].height;
  const rowTolerance = Math.max(2, medianHeight * 0.5);
  return boxes.sort((left, right) => {
    if (Math.abs(left.y - right.y) <= rowTolerance) return left.x - right.x;
    return left.y - right.y;
  });
}

export function detectFrames(data, width, height, options) {
  const mask = buildForegroundMask(data, width, height, options.background, options.tolerance);
  const components = findConnectedComponents(mask, width, height, options.minArea)
    .filter((box) => !isBorderArtifact(box, width, height));
  return sortBoxesReadingOrder(mergeNearbyBoxes(components, options.mergeGap));
}

export function calculateCenteredLayout(frame, padding = 0) {
  const anchorX = frame.anchorX ?? frame.x + frame.width / 2;
  const anchorY = frame.anchorY ?? frame.y + frame.height / 2;
  const halfWidth = Math.ceil(Math.max(anchorX - frame.x, frame.x + frame.width - anchorX)) + padding;
  const halfHeight = Math.ceil(Math.max(anchorY - frame.y, frame.y + frame.height - anchorY)) + padding;
  return {
    halfWidth,
    halfHeight,
    width: Math.max(1, halfWidth * 2),
    height: Math.max(1, halfHeight * 2),
    drawX: halfWidth - (anchorX - frame.x),
    drawY: halfHeight - (anchorY - frame.y)
  };
}

export function calculateUniformLayout(frames, padding = 0) {
  const layouts = frames.map((frame) => calculateCenteredLayout(frame, padding));
  const halfWidth = Math.max(1, ...layouts.map((layout) => layout.halfWidth));
  const halfHeight = Math.max(1, ...layouts.map((layout) => layout.halfHeight));
  return { halfWidth, halfHeight, width: halfWidth * 2, height: halfHeight * 2 };
}

export function rgbaToHex(color) {
  return `#${[color.r, color.g, color.b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgba(hex, alpha = 255) {
  const value = hex.replace("#", "");
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
    a: alpha
  };
}
