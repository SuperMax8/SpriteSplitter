const encoder = new TextEncoder();

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(type, data) {
  let crc = 0xffffffff;
  for (const byte of type) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(name, data) {
  const type = encoder.encode(name);
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(type, 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, crc32(type, data));
  return bytes;
}

function uint32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

async function deflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function scanlines(frame) {
  const rowLength = frame.width * 4;
  const data = new Uint8Array((rowLength + 1) * frame.height);
  for (let row = 0; row < frame.height; row += 1) {
    const targetOffset = row * (rowLength + 1);
    data[targetOffset] = 0;
    data.set(frame.data.subarray(row * rowLength, (row + 1) * rowLength), targetOffset + 1);
  }
  return data;
}

function frameControl(sequence, width, height, delay) {
  const data = new Uint8Array(26);
  const view = new DataView(data.buffer);
  view.setUint32(0, sequence);
  view.setUint32(4, width);
  view.setUint32(8, height);
  view.setUint16(20, delay);
  view.setUint16(22, 1000);
  data[24] = 0;
  data[25] = 0;
  return data;
}

export async function createApng(frames, fps = 10) {
  if (!frames.length) throw new Error("At least one animation frame is required");
  const { width, height } = frames[0];
  if (!width || !height) throw new Error("Animation frames must have valid dimensions");
  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height || frame.data.length !== width * height * 4) {
      throw new Error("All animation frames must share the same dimensions");
    }
  }

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);

  const animationControl = new Uint8Array(8);
  const animationView = new DataView(animationControl.buffer);
  animationView.setUint32(0, frames.length);
  animationView.setUint32(4, 0);

  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("acTL", animationControl)
  ];
  const delay = Math.max(1, Math.min(65535, Math.round(1000 / clampFps(fps))));
  let sequence = 0;

  for (let index = 0; index < frames.length; index += 1) {
    parts.push(chunk("fcTL", frameControl(sequence++, width, height, delay)));
    const compressed = await deflate(scanlines(frames[index]));
    if (index === 0) {
      parts.push(chunk("IDAT", compressed));
    } else {
      const frameData = new Uint8Array(4 + compressed.length);
      frameData.set(uint32(sequence++), 0);
      frameData.set(compressed, 4);
      parts.push(chunk("fdAT", frameData));
    }
  }

  parts.push(chunk("IEND", new Uint8Array()));
  return new Blob(parts, { type: "image/png" });
}

function clampFps(fps) {
  return Math.max(1, Math.min(60, Number(fps) || 10));
}
