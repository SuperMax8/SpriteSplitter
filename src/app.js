import {
  calculateCenteredLayout,
  calculateUniformLayout,
  detectFrames,
  hexToRgba,
  inferBackgroundColor,
  isBackgroundPixel,
  rgbaToHex
} from "./sprite-core.js";
import { createApng } from "./apng.js";
import { createStoredZip } from "./zip.js";

const elements = Object.fromEntries([
  "openButton", "openProjectButton", "saveProjectButton", "emptyOpenButton", "fileInput", "projectInput",
  "exportButton", "fileMeta", "dropZone", "dropOverlay",
  "stage", "editorCanvas", "emptyState", "frameCount", "zoomOutButton", "zoomInButton", "zoomValue", "fitButton",
  "backgroundColor", "backgroundHex", "eyedropperButton", "autoColorButton", "toleranceInput", "toleranceValue",
  "minAreaInput", "minAreaValue", "mergeGapInput", "mergeGapValue", "detectButton", "deleteButton",
  "inspectorEmpty", "inspectorContent", "selectedFrameTitle", "selectedFrameIndex", "selectionCount", "frameNameInput",
  "frameXInput", "frameYInput", "frameWidthInput", "frameHeightInput", "anchorXInput", "anchorYInput",
  "resetAnchorButton", "previewCanvas", "previewSize", "transparentInput", "uniformInput", "paddingInput",
  "prefixInput", "animationSelectionCount", "animationNameInput", "animationFpsInput", "selectionOrder",
  "animationCanvas", "animationPreviewSize", "previousFrameButton", "playAnimationButton", "nextFrameButton",
  "animationFrameCounter", "exportAnimationButton", "toast"
].map((id) => [id, document.getElementById(id)]));

const ctx = elements.editorCanvas.getContext("2d");
const previewCtx = elements.previewCanvas.getContext("2d");
const animationCtx = elements.animationCanvas.getContext("2d");
const sourceCanvas = document.createElement("canvas");
const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });

const state = {
  file: null,
  image: null,
  imageData: null,
  background: { r: 255, g: 255, b: 255, a: 255 },
  frames: [],
  selectedIds: [],
  activeId: null,
  nextId: 1,
  tool: "select",
  zoom: 1,
  panX: 0,
  panY: 0,
  drag: null,
  spacePressed: false,
  history: [],
  historyIndex: -1,
  renderWidth: 0,
  renderHeight: 0,
  detectionTimer: 0,
  animationIndex: 0,
  animationTimer: 0,
  animationPlaying: false
};

const toolButtons = [...document.querySelectorAll("[data-tool]")];
const imageDependentControls = [
  elements.exportButton, elements.saveProjectButton, elements.backgroundColor, elements.eyedropperButton, elements.autoColorButton,
  elements.toleranceInput, elements.minAreaInput, elements.mergeGapInput, elements.detectButton,
  elements.zoomOutButton, elements.zoomInButton, elements.fitButton, ...toolButtons
];

let toastTimer = 0;

function showToast(message, duration = 2600) {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("visible"), duration);
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function selectedFrame() {
  const id = state.activeId ?? state.selectedIds.at(-1);
  return state.frames.find((frame) => frame.id === id) ?? null;
}

function selectedFrames() {
  const framesById = new Map(state.frames.map((frame) => [frame.id, frame]));
  return state.selectedIds.map((id) => framesById.get(id)).filter(Boolean);
}

function isFrameSelected(id) {
  return state.selectedIds.includes(id);
}

function formatFrameName(index) {
  const prefix = sanitizeFileName(elements.prefixInput.value.trim()) || "frame";
  return `${prefix}_${String(index + 1).padStart(3, "0")}`;
}

function sanitizeFileName(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").replace(/[. ]+$/g, "").trim();
}

function makeFrame(box, index) {
  return {
    id: state.nextId++,
    name: formatFrameName(index),
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.max(1, Math.round(box.width)),
    height: Math.max(1, Math.round(box.height)),
    anchorX: Math.round((box.x + box.width / 2) * 2) / 2,
    anchorY: Math.round((box.y + box.height / 2) * 2) / 2
  };
}

function setControlsEnabled(enabled) {
  imageDependentControls.forEach((control) => { control.disabled = !enabled; });
  updateSelectionControls();
}

function updateRangeLabels() {
  elements.toleranceValue.value = elements.toleranceInput.value;
  elements.minAreaValue.value = `${elements.minAreaInput.value} px`;
  elements.mergeGapValue.value = `${elements.mergeGapInput.value} px`;
}

function updateBackgroundControls() {
  const hex = rgbaToHex(state.background);
  elements.backgroundColor.value = hex;
  elements.backgroundHex.textContent = state.background.a === 0 ? "Transparent" : hex.toUpperCase();
}

function pushHistory() {
  const snapshot = JSON.stringify({
    frames: state.frames,
    selectedIds: state.selectedIds,
    activeId: state.activeId,
    nextId: state.nextId
  });
  if (state.history[state.historyIndex] === snapshot) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snapshot);
  if (state.history.length > 60) state.history.shift();
  state.historyIndex = state.history.length - 1;
}

function restoreHistory(index) {
  if (index < 0 || index >= state.history.length) return;
  const snapshot = JSON.parse(state.history[index]);
  state.frames = snapshot.frames;
  state.selectedIds = snapshot.selectedIds ?? (snapshot.selectedId ? [snapshot.selectedId] : []);
  state.activeId = snapshot.activeId ?? state.selectedIds.at(-1) ?? null;
  state.nextId = snapshot.nextId;
  state.historyIndex = index;
  updateInterface();
}

function updateFrameStatus() {
  const count = state.frames.length;
  const status = document.querySelector(".status-pill");
  status.classList.toggle("ready", Boolean(state.image));
  elements.frameCount.textContent = !state.image
    ? "Waiting for an image"
    : `${count} frame${count === 1 ? "" : "s"} ${count ? "ready" : "detected"}`;
}

function setTool(tool) {
  state.tool = tool;
  toolButtons.forEach((button) => button.classList.toggle("active", button.dataset.tool === tool));
  elements.eyedropperButton.classList.toggle("active", tool === "eyedropper");
  updateCursor();
}

function updateCursor() {
  if (state.drag?.type === "pan") elements.stage.style.cursor = "grabbing";
  else if (state.spacePressed) elements.stage.style.cursor = "grab";
  else if (state.tool === "add" || state.tool === "marquee") elements.stage.style.cursor = "crosshair";
  else if (state.tool === "anchor" || state.tool === "eyedropper") elements.stage.style.cursor = "crosshair";
  else elements.stage.style.cursor = "default";
}

function resizeCanvas() {
  const rect = elements.editorCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  state.renderWidth = rect.width;
  state.renderHeight = rect.height;
  const width = Math.max(1, Math.round(rect.width * dpr));
  const height = Math.max(1, Math.round(rect.height * dpr));
  if (elements.editorCanvas.width !== width || elements.editorCanvas.height !== height) {
    elements.editorCanvas.width = width;
    elements.editorCanvas.height = height;
  }
  render();
}

function fitImage() {
  if (!state.image || !state.renderWidth || !state.renderHeight) return;
  const margin = 50;
  state.zoom = clamp(Math.min(
    (state.renderWidth - margin * 2) / state.image.width,
    (state.renderHeight - margin * 2) / state.image.height
  ), 0.02, 32);
  state.panX = (state.renderWidth - state.image.width * state.zoom) / 2;
  state.panY = (state.renderHeight - state.image.height * state.zoom) / 2;
  render();
}

function screenToWorld(screenX, screenY) {
  return { x: (screenX - state.panX) / state.zoom, y: (screenY - state.panY) / state.zoom };
}

function pointerPosition(event) {
  const rect = elements.editorCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function pointInsideFrame(point, frame) {
  return point.x >= frame.x && point.x <= frame.x + frame.width
    && point.y >= frame.y && point.y <= frame.y + frame.height;
}

function frameAtPoint(point) {
  return [...state.frames].reverse().find((frame) => pointInsideFrame(point, frame)) ?? null;
}

function handleAtPoint(point, frame) {
  if (!frame) return null;
  const radius = 8 / state.zoom;
  const positions = {
    nw: [frame.x, frame.y], n: [frame.x + frame.width / 2, frame.y], ne: [frame.x + frame.width, frame.y],
    e: [frame.x + frame.width, frame.y + frame.height / 2], se: [frame.x + frame.width, frame.y + frame.height],
    s: [frame.x + frame.width / 2, frame.y + frame.height], sw: [frame.x, frame.y + frame.height],
    w: [frame.x, frame.y + frame.height / 2]
  };
  return Object.entries(positions).find(([, position]) => (
    Math.abs(point.x - position[0]) <= radius && Math.abs(point.y - position[1]) <= radius
  ))?.[0] ?? null;
}

function render() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, state.renderWidth, state.renderHeight);
  elements.zoomValue.value = `${Math.round(state.zoom * 100)}%`;
  if (!state.image) return;

  ctx.save();
  ctx.translate(state.panX, state.panY);
  ctx.scale(state.zoom, state.zoom);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sourceCanvas, 0, 0);

  const lineWidth = 1.5 / state.zoom;
  const fontSize = Math.max(9 / state.zoom, 11 / state.zoom);
  const primaryId = state.activeId;
  state.frames.forEach((frame, index) => {
    const selected = isFrameSelected(frame.id);
    const primary = frame.id === primaryId;
    ctx.fillStyle = selected ? "rgba(232, 255, 101, .10)" : "rgba(101, 214, 255, .045)";
    ctx.fillRect(frame.x, frame.y, frame.width, frame.height);
    ctx.strokeStyle = selected ? "#e8ff65" : "#65d6ff";
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(selected ? [] : [5 / state.zoom, 3 / state.zoom]);
    ctx.strokeRect(frame.x, frame.y, frame.width, frame.height);

    ctx.setLineDash([]);
    ctx.font = `600 ${fontSize}px ui-monospace, monospace`;
    const label = String(index + 1).padStart(2, "0");
    const labelWidth = ctx.measureText(label).width + 7 / state.zoom;
    const labelHeight = 16 / state.zoom;
    ctx.fillStyle = selected ? "#e8ff65" : "#65d6ff";
    ctx.fillRect(frame.x, frame.y - labelHeight, labelWidth, labelHeight);
    ctx.fillStyle = "#101216";
    ctx.fillText(label, frame.x + 3.5 / state.zoom, frame.y - 4 / state.zoom);

    if (primary) drawSelection(frame);
    drawAnchor(frame, selected);
  });

  if (state.drag?.type === "add" || state.drag?.type === "marquee") {
    const box = normalizedBox(state.drag.start, state.drag.current);
    ctx.fillStyle = "rgba(232, 255, 101, .08)";
    ctx.fillRect(box.x, box.y, box.width, box.height);
    ctx.strokeStyle = "#e8ff65";
    ctx.lineWidth = lineWidth;
    ctx.setLineDash([5 / state.zoom, 3 / state.zoom]);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
  }
  ctx.restore();
}

function drawSelection(frame) {
  const size = 7 / state.zoom;
  const points = [
    [frame.x, frame.y], [frame.x + frame.width / 2, frame.y], [frame.x + frame.width, frame.y],
    [frame.x + frame.width, frame.y + frame.height / 2], [frame.x + frame.width, frame.y + frame.height],
    [frame.x + frame.width / 2, frame.y + frame.height], [frame.x, frame.y + frame.height],
    [frame.x, frame.y + frame.height / 2]
  ];
  ctx.fillStyle = "#101216";
  ctx.strokeStyle = "#e8ff65";
  ctx.lineWidth = 1 / state.zoom;
  for (const [x, y] of points) {
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
    ctx.strokeRect(x - size / 2, y - size / 2, size, size);
  }
}

function drawAnchor(frame, selected) {
  const x = frame.anchorX ?? frame.x + frame.width / 2;
  const y = frame.anchorY ?? frame.y + frame.height / 2;
  const radius = (selected ? 6 : 4) / state.zoom;
  ctx.strokeStyle = selected ? "#ff6874" : "rgba(255,104,116,.7)";
  ctx.lineWidth = 1.5 / state.zoom;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.moveTo(x - radius * 1.7, y);
  ctx.lineTo(x + radius * 1.7, y);
  ctx.moveTo(x, y - radius * 1.7);
  ctx.lineTo(x, y + radius * 1.7);
  ctx.stroke();
}

function normalizedBox(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  };
}

function updateInterface() {
  updateFrameStatus();
  updateInspector();
  setControlsEnabled(Boolean(state.image));
  updateAnimationPanel();
  render();
}

function updateSelectionControls() {
  const count = state.selectedIds.length;
  elements.deleteButton.disabled = count === 0;
  elements.exportAnimationButton.disabled = count === 0;
  elements.previousFrameButton.disabled = count === 0;
  elements.playAnimationButton.disabled = count === 0;
  elements.nextFrameButton.disabled = count === 0;
}

function updateInspector() {
  const frame = selectedFrame();
  elements.inspectorEmpty.classList.toggle("hidden", Boolean(frame));
  elements.inspectorContent.classList.toggle("hidden", !frame);
  updateSelectionControls();
  if (!frame) return;
  const index = state.frames.indexOf(frame);
  elements.selectedFrameTitle.textContent = `Frame ${String(index + 1).padStart(3, "0")}`;
  elements.selectedFrameIndex.textContent = `${index + 1} / ${state.frames.length}`;
  elements.selectionCount.textContent = `${state.selectedIds.length} selected`;
  elements.frameNameInput.value = frame.name;
  elements.frameXInput.value = frame.x;
  elements.frameYInput.value = frame.y;
  elements.frameWidthInput.value = frame.width;
  elements.frameHeightInput.value = frame.height;
  elements.anchorXInput.value = frame.anchorX;
  elements.anchorYInput.value = frame.anchorY;
  if (!state.drag) renderPreview();
}

function renderPreview() {
  const frame = selectedFrame();
  const width = elements.previewCanvas.clientWidth || 248;
  const height = elements.previewCanvas.clientHeight || 150;
  const dpr = window.devicePixelRatio || 1;
  elements.previewCanvas.width = Math.round(width * dpr);
  elements.previewCanvas.height = Math.round(height * dpr);
  previewCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  previewCtx.clearRect(0, 0, width, height);
  if (!frame || !state.image) return;

  const padding = Math.max(0, Number.parseInt(elements.paddingInput.value, 10) || 0);
  const layout = elements.uniformInput.checked
    ? calculateUniformLayout(state.frames, padding)
    : calculateCenteredLayout(frame, padding);
  elements.previewSize.value = `${layout.width} × ${layout.height}`;
  const scale = Math.min((width - 26) / layout.width, (height - 26) / layout.height, 10);
  const outputX = (width - layout.width * scale) / 2;
  const outputY = (height - layout.height * scale) / 2;

  const checkerSize = 8;
  const previewWidth = layout.width * scale;
  const previewHeight = layout.height * scale;
  for (let row = 0; row < Math.ceil(previewHeight / checkerSize); row += 1) {
    for (let column = 0; column < Math.ceil(previewWidth / checkerSize); column += 1) {
      previewCtx.fillStyle = (row + column) % 2 ? "#191c20" : "#22262b";
      previewCtx.fillRect(
        outputX + column * checkerSize,
        outputY + row * checkerSize,
        Math.min(checkerSize, previewWidth - column * checkerSize),
        Math.min(checkerSize, previewHeight - row * checkerSize)
      );
    }
  }
  previewCtx.strokeStyle = "#393e46";
  previewCtx.strokeRect(outputX, outputY, previewWidth, previewHeight);
  const centerX = outputX + layout.width * scale / 2;
  const centerY = outputY + layout.height * scale / 2;
  const exportPreview = createExportCanvas(frame, layout);
  previewCtx.imageSmoothingEnabled = false;
  previewCtx.drawImage(exportPreview, outputX, outputY, previewWidth, previewHeight);
  previewCtx.strokeStyle = "rgba(255,104,116,.75)";
  previewCtx.beginPath();
  previewCtx.moveTo(centerX - 7, centerY);
  previewCtx.lineTo(centerX + 7, centerY);
  previewCtx.moveTo(centerX, centerY - 7);
  previewCtx.lineTo(centerX, centerY + 7);
  previewCtx.stroke();
}

function updateAnimationPanel() {
  const frames = selectedFrames();
  const count = frames.length;
  state.animationIndex = count ? clamp(state.animationIndex, 0, count - 1) : 0;
  elements.animationSelectionCount.textContent = `${count} frame${count === 1 ? "" : "s"}`;
  elements.selectionOrder.textContent = count
    ? frames.map((frame) => `#${state.frames.indexOf(frame) + 1}`).join(" → ")
    : "Select frames to build an animation";
  elements.animationFrameCounter.value = count ? `${state.animationIndex + 1} / ${count}` : "0 / 0";
  updateSelectionControls();
  renderAnimationPreview();
}

function renderAnimationPreview() {
  const frames = selectedFrames();
  const width = elements.animationCanvas.clientWidth || 248;
  const height = elements.animationCanvas.clientHeight || 150;
  const dpr = window.devicePixelRatio || 1;
  elements.animationCanvas.width = Math.round(width * dpr);
  elements.animationCanvas.height = Math.round(height * dpr);
  animationCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  animationCtx.clearRect(0, 0, width, height);
  if (!frames.length || !state.image) {
    elements.animationPreviewSize.value = "0 × 0";
    return;
  }

  const padding = Math.max(0, Number.parseInt(elements.paddingInput.value, 10) || 0);
  const layout = calculateUniformLayout(frames, padding);
  elements.animationPreviewSize.value = `${layout.width} × ${layout.height}`;
  const scale = Math.min((width - 26) / layout.width, (height - 26) / layout.height, 10);
  const previewWidth = layout.width * scale;
  const previewHeight = layout.height * scale;
  const outputX = (width - previewWidth) / 2;
  const outputY = (height - previewHeight) / 2;
  const checkerSize = 8;
  for (let row = 0; row < Math.ceil(previewHeight / checkerSize); row += 1) {
    for (let column = 0; column < Math.ceil(previewWidth / checkerSize); column += 1) {
      animationCtx.fillStyle = (row + column) % 2 ? "#191c20" : "#22262b";
      animationCtx.fillRect(
        outputX + column * checkerSize,
        outputY + row * checkerSize,
        Math.min(checkerSize, previewWidth - column * checkerSize),
        Math.min(checkerSize, previewHeight - row * checkerSize)
      );
    }
  }
  animationCtx.strokeStyle = "#393e46";
  animationCtx.strokeRect(outputX, outputY, previewWidth, previewHeight);
  const frameCanvas = createExportCanvas(frames[state.animationIndex], layout);
  animationCtx.imageSmoothingEnabled = false;
  animationCtx.drawImage(frameCanvas, outputX, outputY, previewWidth, previewHeight);
  const centerX = outputX + previewWidth / 2;
  const centerY = outputY + previewHeight / 2;
  animationCtx.strokeStyle = "rgba(255,104,116,.85)";
  animationCtx.beginPath();
  animationCtx.moveTo(centerX - 7, centerY);
  animationCtx.lineTo(centerX + 7, centerY);
  animationCtx.moveTo(centerX, centerY - 7);
  animationCtx.lineTo(centerX, centerY + 7);
  animationCtx.stroke();
  elements.animationFrameCounter.value = `${state.animationIndex + 1} / ${frames.length}`;
}

function stopAnimation() {
  window.clearTimeout(state.animationTimer);
  state.animationPlaying = false;
  elements.playAnimationButton.textContent = "▶";
  elements.playAnimationButton.setAttribute("aria-label", "Play animation");
}

function scheduleAnimationFrame() {
  if (!state.animationPlaying) return;
  const frames = selectedFrames();
  if (!frames.length) {
    stopAnimation();
    return;
  }
  const fps = clamp(Number(elements.animationFpsInput.value) || 10, 1, 60);
  state.animationTimer = window.setTimeout(() => {
    state.animationIndex = (state.animationIndex + 1) % frames.length;
    renderAnimationPreview();
    scheduleAnimationFrame();
  }, 1000 / fps);
}

function toggleAnimation() {
  if (state.animationPlaying) {
    stopAnimation();
    return;
  }
  if (!selectedFrames().length) return;
  state.animationPlaying = true;
  elements.playAnimationButton.textContent = "❚❚";
  elements.playAnimationButton.setAttribute("aria-label", "Pause animation");
  scheduleAnimationFrame();
}

function stepAnimation(direction) {
  stopAnimation();
  const count = selectedFrames().length;
  if (!count) return;
  state.animationIndex = (state.animationIndex + direction + count) % count;
  renderAnimationPreview();
}

async function exportAnimation() {
  const frames = selectedFrames();
  if (!frames.length) {
    showToast("Select at least one frame for the animation.");
    return;
  }
  stopAnimation();
  elements.exportAnimationButton.disabled = true;
  elements.exportAnimationButton.textContent = "Encoding…";
  try {
    const padding = Math.max(0, Number.parseInt(elements.paddingInput.value, 10) || 0);
    const layout = calculateUniformLayout(frames, padding);
    const name = sanitizeFileName(elements.animationNameInput.value) || "animation";
    const digits = Math.max(3, String(frames.length).length);
    const animationFrames = [];
    const archiveFiles = [];
    const manifestFrames = [];

    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      const canvas = createExportCanvas(frame, layout);
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      animationFrames.push({ width: canvas.width, height: canvas.height, data });
      const fileName = `${name}_${String(index + 1).padStart(digits, "0")}.png`;
      const blob = await canvasToBlob(canvas);
      archiveFiles.push({ name: `${name}/${fileName}`, data: new Uint8Array(await blob.arrayBuffer()) });
      manifestFrames.push({
        index: index + 1,
        file: fileName,
        sourceFrameId: frame.id,
        sourceName: frame.name,
        anchor: { x: frame.anchorX, y: frame.anchorY }
      });
    }

    const fps = clamp(Number(elements.animationFpsInput.value) || 10, 1, 60);
    const apng = await createApng(animationFrames, fps);
    archiveFiles.push({
      name: `${name}/${name}_animated.png`,
      data: new Uint8Array(await apng.arrayBuffer())
    });
    const manifest = {
      type: "sprite-splitter-animation",
      version: 1,
      name,
      fps,
      width: layout.width,
      height: layout.height,
      frameCount: frames.length,
      frames: manifestFrames
    };
    archiveFiles.push({
      name: `${name}/animation.json`,
      data: new TextEncoder().encode(JSON.stringify(manifest, null, 2))
    });

    downloadBlob(createStoredZip(archiveFiles), `${name}.zip`);
    showToast(`${frames.length} selected frames exported as ${name}.zip.`, 4000);
  } catch (error) {
    console.error(error);
    showToast(`Animation export failed: ${error.message}`);
  } finally {
    elements.exportAnimationButton.textContent = "Export selected animation";
    updateSelectionControls();
  }
}

async function loadFile(file, project = null) {
  if (!file || (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png"))) {
    showToast("Please choose a PNG file.");
    return;
  }
  try {
    stopAnimation();
    const bitmap = await createImageBitmap(file);
    state.image?.close?.();
    state.file = file;
    state.image = bitmap;
    sourceCanvas.width = bitmap.width;
    sourceCanvas.height = bitmap.height;
    sourceCtx.clearRect(0, 0, bitmap.width, bitmap.height);
    sourceCtx.drawImage(bitmap, 0, 0);
    state.imageData = sourceCtx.getImageData(0, 0, bitmap.width, bitmap.height);
    state.background = inferBackgroundColor(state.imageData.data, bitmap.width, bitmap.height);
    state.frames = [];
    state.selectedIds = [];
    state.activeId = null;
    state.nextId = 1;
    state.history = [];
    state.historyIndex = -1;
    elements.fileMeta.textContent = `${file.name} · ${bitmap.width} × ${bitmap.height}px`;
    elements.emptyState.classList.add("hidden");
    updateBackgroundControls();
    setControlsEnabled(true);
    setTool("select");
    fitImage();
    if (project) {
      restoreProjectState(project);
      pushHistory();
      updateInterface();
      showToast(`Project loaded with ${state.frames.length} frames.`);
    } else {
      await runDetection();
    }
  } catch (error) {
    console.error(error);
    showToast("This PNG could not be opened.");
  }
}

function restoreProjectState(project) {
  const validFrames = Array.isArray(project.frames) ? project.frames : [];
  state.background = {
    r: clamp(Number(project.detection?.background?.r) || 0, 0, 255),
    g: clamp(Number(project.detection?.background?.g) || 0, 0, 255),
    b: clamp(Number(project.detection?.background?.b) || 0, 0, 255),
    a: clamp(Number(project.detection?.background?.a) || 0, 0, 255)
  };
  state.frames = validFrames.map((frame, index) => ({
    id: Number(frame.id) || index + 1,
    name: sanitizeFileName(String(frame.name ?? "")) || formatFrameName(index),
    x: clamp(Math.round(Number(frame.x) || 0), 0, state.image.width - 1),
    y: clamp(Math.round(Number(frame.y) || 0), 0, state.image.height - 1),
    width: Math.max(1, Math.round(Number(frame.width) || 1)),
    height: Math.max(1, Math.round(Number(frame.height) || 1)),
    anchorX: Number(frame.anchorX),
    anchorY: Number(frame.anchorY)
  })).map((frame) => {
    frame.width = Math.min(frame.width, state.image.width - frame.x);
    frame.height = Math.min(frame.height, state.image.height - frame.y);
    frame.anchorX = Number.isFinite(frame.anchorX)
      ? clamp(frame.anchorX, frame.x, frame.x + frame.width)
      : frame.x + frame.width / 2;
    frame.anchorY = Number.isFinite(frame.anchorY)
      ? clamp(frame.anchorY, frame.y, frame.y + frame.height)
      : frame.y + frame.height / 2;
    return frame;
  });
  state.nextId = Math.max(0, ...state.frames.map((frame) => frame.id)) + 1;
  const validIds = new Set(state.frames.map((frame) => frame.id));
  state.selectedIds = (project.selection?.orderedIds ?? []).filter((id) => validIds.has(id));
  state.activeId = validIds.has(project.selection?.activeId)
    ? project.selection.activeId
    : state.selectedIds.at(-1) ?? null;

  elements.toleranceInput.value = clamp(Number(project.detection?.tolerance) || 0, 0, 128);
  elements.minAreaInput.value = clamp(Number(project.detection?.minArea) || 1, 1, 500);
  elements.mergeGapInput.value = clamp(Number(project.detection?.mergeGap) || 0, 0, 32);
  elements.transparentInput.checked = project.export?.transparent !== false;
  elements.uniformInput.checked = project.export?.uniform !== false;
  elements.paddingInput.value = clamp(Number(project.export?.padding) || 0, 0, 512);
  elements.prefixInput.value = String(project.export?.prefix ?? "frame");
  elements.animationNameInput.value = String(project.animation?.name ?? "animation");
  elements.animationFpsInput.value = clamp(Number(project.animation?.fps) || 10, 1, 60);
  state.animationIndex = clamp(Number(project.animation?.index) || 0, 0, Math.max(0, state.selectedIds.length - 1));
  updateRangeLabels();
  updateBackgroundControls();
}

async function loadProjectFile(file) {
  if (!file) return;
  try {
    const project = JSON.parse(await file.text());
    if (project.type !== "sprite-splitter-project" || project.version !== 1 || !project.source?.dataUrl) {
      throw new Error("Unsupported project file");
    }
    const response = await fetch(project.source.dataUrl);
    const blob = await response.blob();
    const imageFile = new File([blob], project.source.name || "sprite-sheet.png", { type: "image/png" });
    await loadFile(imageFile, project);
  } catch (error) {
    console.error(error);
    showToast(`Project could not be opened: ${error.message}`);
  }
}

function saveProject() {
  if (!state.image) return;
  try {
    const project = {
      type: "sprite-splitter-project",
      version: 1,
      savedAt: new Date().toISOString(),
      source: {
        name: state.file?.name || "sprite-sheet.png",
        width: state.image.width,
        height: state.image.height,
        dataUrl: sourceCanvas.toDataURL("image/png")
      },
      detection: {
        background: state.background,
        tolerance: Number(elements.toleranceInput.value),
        minArea: Number(elements.minAreaInput.value),
        mergeGap: Number(elements.mergeGapInput.value)
      },
      frames: state.frames,
      selection: { orderedIds: state.selectedIds, activeId: state.activeId },
      export: {
        transparent: elements.transparentInput.checked,
        uniform: elements.uniformInput.checked,
        padding: Number(elements.paddingInput.value) || 0,
        prefix: elements.prefixInput.value
      },
      animation: {
        name: elements.animationNameInput.value,
        fps: Number(elements.animationFpsInput.value) || 10,
        index: state.animationIndex
      }
    };
    const blob = new Blob([JSON.stringify(project)], { type: "application/x-sprite-splitter+json" });
    const baseName = sanitizeFileName(state.file?.name.replace(/\.png$/i, "") ?? "sprite-project");
    downloadBlob(blob, `${baseName || "sprite-project"}.spritesplitter`);
    showToast("Project saved.");
  } catch (error) {
    console.error(error);
    showToast(`Project save failed: ${error.message}`);
  }
}

async function runDetection() {
  if (!state.imageData) return;
  stopAnimation();
  elements.detectButton.disabled = true;
  elements.detectButton.textContent = "Detecting…";
  await new Promise((resolve) => window.setTimeout(resolve, 20));
  try {
    const boxes = detectFrames(state.imageData.data, state.image.width, state.image.height, {
      background: state.background,
      tolerance: Number(elements.toleranceInput.value),
      minArea: Number(elements.minAreaInput.value),
      mergeGap: Number(elements.mergeGapInput.value)
    });
    state.frames = boxes.map(makeFrame);
    state.selectedIds = state.frames[0] ? [state.frames[0].id] : [];
    state.activeId = state.frames[0]?.id ?? null;
    state.history = [];
    state.historyIndex = -1;
    pushHistory();
    updateInterface();
    showToast(`${state.frames.length} frame${state.frames.length === 1 ? "" : "s"} detected.`);
  } catch (error) {
    console.error(error);
    showToast("Detection failed. Try a higher minimum area.");
  } finally {
    elements.detectButton.disabled = false;
    elements.detectButton.textContent = "Detect frames";
  }
}

function scheduleDetection(delay = 0) {
  window.clearTimeout(state.detectionTimer);
  state.detectionTimer = window.setTimeout(() => runDetection(), delay);
}

function sampleBackground(point) {
  if (!state.imageData) return;
  const x = clamp(Math.floor(point.x), 0, state.image.width - 1);
  const y = clamp(Math.floor(point.y), 0, state.image.height - 1);
  const offset = (y * state.image.width + x) * 4;
  const data = state.imageData.data;
  state.background = { r: data[offset], g: data[offset + 1], b: data[offset + 2], a: data[offset + 3] };
  updateBackgroundControls();
  setTool("select");
  showToast(`Background sampled at ${x}, ${y}.`);
  scheduleDetection();
}

function setSelection(ids, activeId = ids.at(-1) ?? null, resetAnimation = true) {
  const validIds = new Set(state.frames.map((frame) => frame.id));
  state.selectedIds = [...new Set(ids)].filter((id) => validIds.has(id));
  state.activeId = state.selectedIds.includes(activeId) ? activeId : state.selectedIds.at(-1) ?? null;
  if (resetAnimation) state.animationIndex = 0;
  updateInspector();
  updateAnimationPanel();
  render();
}

function selectFrame(id, options = {}) {
  if (id == null) {
    setSelection([]);
    return;
  }
  if (options.toggle) {
    if (isFrameSelected(id)) setSelection(state.selectedIds.filter((selectedId) => selectedId !== id));
    else setSelection([...state.selectedIds, id], id);
    return;
  }
  if (options.additive) {
    setSelection(isFrameSelected(id) ? state.selectedIds : [...state.selectedIds, id], id);
    return;
  }
  setSelection(isFrameSelected(id) ? state.selectedIds : [id], id, !isFrameSelected(id));
}

function deleteSelectedFrames() {
  if (!state.selectedIds.length) return;
  const selectedSet = new Set(state.selectedIds);
  const firstIndex = state.frames.findIndex((frame) => selectedSet.has(frame.id));
  state.frames = state.frames.filter((frame) => !selectedSet.has(frame.id));
  const nextFrame = state.frames[Math.min(Math.max(0, firstIndex), state.frames.length - 1)] ?? null;
  state.selectedIds = nextFrame ? [nextFrame.id] : [];
  state.activeId = nextFrame?.id ?? null;
  pushHistory();
  updateInterface();
}

function boxesIntersect(left, right) {
  return left.x <= right.x + right.width
    && left.x + left.width >= right.x
    && left.y <= right.y + right.height
    && left.y + left.height >= right.y;
}

function beginPointerAction(event) {
  if (!state.image) return;
  const screen = pointerPosition(event);
  const world = screenToWorld(screen.x, screen.y);
  const shouldPan = state.spacePressed || event.button === 1 || event.button === 2;
  if (shouldPan) {
    state.drag = { type: "pan", screen, panX: state.panX, panY: state.panY };
  } else if (state.tool === "eyedropper") {
    sampleBackground(world);
  } else if (state.tool === "anchor") {
    const frame = frameAtPoint(world);
    if (frame && pointInsideFrame(world, frame)) {
      selectFrame(frame.id, { additive: !isFrameSelected(frame.id) && state.selectedIds.length > 0 });
      frame.anchorX = Math.round(clamp(world.x, frame.x, frame.x + frame.width) * 2) / 2;
      frame.anchorY = Math.round(clamp(world.y, frame.y, frame.y + frame.height) * 2) / 2;
      pushHistory();
      updateInterface();
    } else {
      showToast("Click inside a frame to select it and place its center.");
    }
  } else if (state.tool === "add") {
    state.drag = { type: "add", start: world, current: world };
  } else if (state.tool === "marquee") {
    state.drag = {
      type: "marquee",
      start: world,
      current: world,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      baseSelection: [...state.selectedIds]
    };
  } else {
    const current = selectedFrame();
    const handle = handleAtPoint(world, current);
    if (handle && current) {
      state.drag = { type: "resize", handle, start: world, original: { ...current }, id: current.id };
    } else {
      const frame = frameAtPoint(world);
      const toggle = event.ctrlKey || event.metaKey;
      const additive = event.shiftKey;
      if (frame) selectFrame(frame.id, { toggle, additive });
      else if (!toggle && !additive) selectFrame(null);
      if (frame && isFrameSelected(frame.id)) {
        const originals = selectedFrames().map((selected) => ({ ...selected }));
        state.drag = { type: "move", start: world, originals };
      }
    }
  }
  if (state.drag) elements.editorCanvas.setPointerCapture(event.pointerId);
  updateCursor();
  event.preventDefault();
}

function movePointerAction(event) {
  if (!state.drag) return;
  const screen = pointerPosition(event);
  const world = screenToWorld(screen.x, screen.y);
  if (state.drag.type === "pan") {
    state.panX = state.drag.panX + screen.x - state.drag.screen.x;
    state.panY = state.drag.panY + screen.y - state.drag.screen.y;
  } else if (state.drag.type === "add" || state.drag.type === "marquee") {
    state.drag.current = {
      x: clamp(world.x, 0, state.image.width),
      y: clamp(world.y, 0, state.image.height)
    };
  } else if (state.drag.type === "move") {
    const minimumDeltaX = Math.max(...state.drag.originals.map((frame) => -frame.x));
    const maximumDeltaX = Math.min(...state.drag.originals.map((frame) => state.image.width - frame.x - frame.width));
    const minimumDeltaY = Math.max(...state.drag.originals.map((frame) => -frame.y));
    const maximumDeltaY = Math.min(...state.drag.originals.map((frame) => state.image.height - frame.y - frame.height));
    const deltaX = clamp(Math.round(world.x - state.drag.start.x), minimumDeltaX, maximumDeltaX);
    const deltaY = clamp(Math.round(world.y - state.drag.start.y), minimumDeltaY, maximumDeltaY);
    for (const original of state.drag.originals) {
      const frame = state.frames.find(({ id }) => id === original.id);
      if (!frame) continue;
      frame.x = original.x + deltaX;
      frame.y = original.y + deltaY;
      frame.anchorX = original.anchorX + deltaX;
      frame.anchorY = original.anchorY + deltaY;
    }
    updateInspector();
  } else if (state.drag.type === "resize") {
    resizeFrameFromHandle(state.drag, world);
    updateInspector();
  }
  render();
}

function resizeFrameFromHandle(drag, world) {
  const frame = state.frames.find(({ id }) => id === drag.id);
  if (!frame) return;
  const original = drag.original;
  let left = original.x;
  let top = original.y;
  let right = original.x + original.width;
  let bottom = original.y + original.height;
  if (drag.handle.includes("w")) left = clamp(Math.round(world.x), 0, right - 1);
  if (drag.handle.includes("e")) right = clamp(Math.round(world.x), left + 1, state.image.width);
  if (drag.handle.includes("n")) top = clamp(Math.round(world.y), 0, bottom - 1);
  if (drag.handle.includes("s")) bottom = clamp(Math.round(world.y), top + 1, state.image.height);
  frame.x = left;
  frame.y = top;
  frame.width = right - left;
  frame.height = bottom - top;
  frame.anchorX = clamp(frame.anchorX, left, right);
  frame.anchorY = clamp(frame.anchorY, top, bottom);
}

function endPointerAction(event) {
  if (!state.drag) return;
  if (state.drag.type === "add") {
    const rawBox = normalizedBox(state.drag.start, state.drag.current);
    const box = {
      x: clamp(Math.round(rawBox.x), 0, state.image.width - 1),
      y: clamp(Math.round(rawBox.y), 0, state.image.height - 1),
      width: Math.max(1, Math.round(rawBox.width)),
      height: Math.max(1, Math.round(rawBox.height))
    };
    box.width = Math.min(box.width, state.image.width - box.x);
    box.height = Math.min(box.height, state.image.height - box.y);
    if (rawBox.width * state.zoom >= 3 && rawBox.height * state.zoom >= 3) {
      const frame = makeFrame(box, state.frames.length);
      state.frames.push(frame);
      state.selectedIds = [frame.id];
      state.activeId = frame.id;
    }
  } else if (state.drag.type === "marquee") {
    const box = normalizedBox(state.drag.start, state.drag.current);
    const matchedIds = state.frames.filter((frame) => boxesIntersect(box, frame)).map((frame) => frame.id);
    const ids = state.drag.additive
      ? [...state.drag.baseSelection, ...matchedIds.filter((id) => !state.drag.baseSelection.includes(id))]
      : matchedIds;
    state.selectedIds = ids;
    state.activeId = ids.at(-1) ?? null;
    state.animationIndex = 0;
  }
  const changed = ["add", "move", "resize", "marquee"].includes(state.drag.type);
  state.drag = null;
  if (changed) pushHistory();
  updateCursor();
  updateInterface();
  if (elements.editorCanvas.hasPointerCapture(event.pointerId)) elements.editorCanvas.releasePointerCapture(event.pointerId);
}

function changeZoom(factor, focus = { x: state.renderWidth / 2, y: state.renderHeight / 2 }) {
  if (!state.image) return;
  const world = screenToWorld(focus.x, focus.y);
  state.zoom = clamp(state.zoom * factor, 0.02, 64);
  state.panX = focus.x - world.x * state.zoom;
  state.panY = focus.y - world.y * state.zoom;
  render();
}

function updateSelectedFromInputs() {
  const frame = selectedFrame();
  if (!frame) return;
  const previousX = frame.x;
  const previousY = frame.y;
  frame.x = clamp(Math.round(Number(elements.frameXInput.value) || 0), 0, state.image.width - 1);
  frame.y = clamp(Math.round(Number(elements.frameYInput.value) || 0), 0, state.image.height - 1);
  frame.width = clamp(Math.round(Number(elements.frameWidthInput.value) || 1), 1, state.image.width - frame.x);
  frame.height = clamp(Math.round(Number(elements.frameHeightInput.value) || 1), 1, state.image.height - frame.y);
  frame.anchorX = clamp(Number(elements.anchorXInput.value), frame.x, frame.x + frame.width);
  frame.anchorY = clamp(Number(elements.anchorYInput.value), frame.y, frame.y + frame.height);
  if (!Number.isFinite(frame.anchorX)) frame.anchorX = frame.x + frame.width / 2;
  if (!Number.isFinite(frame.anchorY)) frame.anchorY = frame.y + frame.height / 2;
  if (previousX !== frame.x && elements.anchorXInput.value === "") frame.anchorX += frame.x - previousX;
  if (previousY !== frame.y && elements.anchorYInput.value === "") frame.anchorY += frame.y - previousY;
  updateInspector();
  renderAnimationPreview();
  render();
}

function createExportCanvas(frame, commonLayout = null) {
  const padding = Math.max(0, Number.parseInt(elements.paddingInput.value, 10) || 0);
  const layout = commonLayout ?? calculateCenteredLayout(frame, padding);
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const exportCtx = canvas.getContext("2d", { willReadFrequently: true });
  const drawX = layout.width / 2 - (frame.anchorX - frame.x);
  const drawY = layout.height / 2 - (frame.anchorY - frame.y);
  exportCtx.imageSmoothingEnabled = false;
  exportCtx.drawImage(sourceCanvas, frame.x, frame.y, frame.width, frame.height, drawX, drawY, frame.width, frame.height);

  if (elements.transparentInput.checked) {
    const imageData = exportCtx.getImageData(0, 0, canvas.width, canvas.height);
    const tolerance = Number(elements.toleranceInput.value);
    for (let offset = 0; offset < imageData.data.length; offset += 4) {
      if (imageData.data[offset + 3] === 0) continue;
      if (isBackgroundPixel(
        imageData.data[offset], imageData.data[offset + 1], imageData.data[offset + 2],
        imageData.data[offset + 3], state.background, tolerance
      )) imageData.data[offset + 3] = 0;
    }
    exportCtx.putImageData(imageData, 0, 0);
  }
  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png"
  ));
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function uniqueExportNames() {
  const used = new Set();
  return state.frames.map((frame, index) => {
    const base = sanitizeFileName(frame.name) || formatFrameName(index);
    let name = base;
    let suffix = 2;
    while (used.has(name.toLowerCase())) name = `${base}_${suffix++}`;
    used.add(name.toLowerCase());
    return `${name}.png`;
  });
}

async function exportFrames() {
  if (!state.frames.length) {
    showToast("There are no frames to export.");
    return;
  }
  let directoryHandle = null;
  if ("showDirectoryPicker" in window) {
    try {
      directoryHandle = await window.showDirectoryPicker({ mode: "readwrite", id: "sprite-splitter-export" });
    } catch (error) {
      if (error.name === "AbortError") return;
      console.warn("Folder picker unavailable; using downloads instead.", error);
    }
  }

  elements.exportButton.disabled = true;
  elements.exportButton.textContent = "Exporting…";
  try {
    const padding = Math.max(0, Number.parseInt(elements.paddingInput.value, 10) || 0);
    const commonLayout = elements.uniformInput.checked ? calculateUniformLayout(state.frames, padding) : null;
    const names = uniqueExportNames();
    const archiveFiles = [];
    for (let index = 0; index < state.frames.length; index += 1) {
      const canvas = createExportCanvas(state.frames[index], commonLayout);
      const blob = await canvasToBlob(canvas);
      if (directoryHandle) {
        const fileHandle = await directoryHandle.getFileHandle(names[index], { create: true });
        const writer = await fileHandle.createWritable();
        await writer.write(blob);
        await writer.close();
      } else {
        archiveFiles.push({ name: names[index], data: new Uint8Array(await blob.arrayBuffer()) });
      }
    }
    if (!directoryHandle) {
      const archive = createStoredZip(archiveFiles);
      const sheetName = sanitizeFileName(state.file?.name.replace(/\.png$/i, "") ?? "sprite-sheet");
      downloadBlob(archive, `${sheetName || "sprite-sheet"}-frames.zip`);
    }
    showToast(`${state.frames.length} PNG file${state.frames.length === 1 ? "" : "s"} exported.`, 4000);
  } catch (error) {
    console.error(error);
    showToast(`Export failed: ${error.message}`);
  } finally {
    elements.exportButton.disabled = false;
    elements.exportButton.textContent = "Export frames";
  }
}

elements.openButton.addEventListener("click", () => elements.fileInput.click());
elements.openProjectButton.addEventListener("click", () => elements.projectInput.click());
elements.saveProjectButton.addEventListener("click", saveProject);
elements.emptyOpenButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", () => loadFile(elements.fileInput.files[0]));
elements.projectInput.addEventListener("change", () => loadProjectFile(elements.projectInput.files[0]));
elements.exportButton.addEventListener("click", exportFrames);
elements.exportAnimationButton.addEventListener("click", exportAnimation);
elements.detectButton.addEventListener("click", runDetection);
elements.deleteButton.addEventListener("click", deleteSelectedFrames);
elements.autoColorButton.addEventListener("click", () => {
  state.background = inferBackgroundColor(state.imageData.data, state.image.width, state.image.height);
  updateBackgroundControls();
  showToast("Background color detected.");
  scheduleDetection();
});
elements.eyedropperButton.addEventListener("click", () => setTool(state.tool === "eyedropper" ? "select" : "eyedropper"));
elements.backgroundColor.addEventListener("input", () => {
  state.background = hexToRgba(elements.backgroundColor.value, 255);
  updateBackgroundControls();
});
elements.backgroundColor.addEventListener("change", () => scheduleDetection());
toolButtons.forEach((button) => button.addEventListener("click", () => setTool(button.dataset.tool)));

for (const input of [elements.toleranceInput, elements.minAreaInput, elements.mergeGapInput]) {
  input.addEventListener("input", updateRangeLabels);
  input.addEventListener("change", () => scheduleDetection());
}
elements.zoomOutButton.addEventListener("click", () => changeZoom(0.8));
elements.zoomInButton.addEventListener("click", () => changeZoom(1.25));
elements.fitButton.addEventListener("click", fitImage);
elements.editorCanvas.addEventListener("pointerdown", beginPointerAction);
elements.editorCanvas.addEventListener("pointermove", movePointerAction);
elements.editorCanvas.addEventListener("pointerup", endPointerAction);
elements.editorCanvas.addEventListener("pointercancel", endPointerAction);
elements.editorCanvas.addEventListener("contextmenu", (event) => event.preventDefault());
elements.editorCanvas.addEventListener("wheel", (event) => {
  if (!state.image) return;
  event.preventDefault();
  changeZoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, pointerPosition(event));
}, { passive: false });

elements.frameNameInput.addEventListener("change", () => {
  const frame = selectedFrame();
  if (!frame) return;
  frame.name = sanitizeFileName(elements.frameNameInput.value) || formatFrameName(state.frames.indexOf(frame));
  pushHistory();
  updateInspector();
});
for (const input of [elements.frameXInput, elements.frameYInput, elements.frameWidthInput, elements.frameHeightInput,
  elements.anchorXInput, elements.anchorYInput]) {
  input.addEventListener("change", () => { updateSelectedFromInputs(); pushHistory(); });
}
elements.resetAnchorButton.addEventListener("click", () => {
  const frame = selectedFrame();
  if (!frame) return;
  frame.anchorX = frame.x + frame.width / 2;
  frame.anchorY = frame.y + frame.height / 2;
  pushHistory();
  updateInterface();
});
for (const input of [elements.paddingInput, elements.uniformInput, elements.transparentInput]) {
  input.addEventListener("input", () => {
    renderPreview();
    renderAnimationPreview();
  });
}
elements.previousFrameButton.addEventListener("click", () => stepAnimation(-1));
elements.playAnimationButton.addEventListener("click", toggleAnimation);
elements.nextFrameButton.addEventListener("click", () => stepAnimation(1));
elements.animationFpsInput.addEventListener("change", () => {
  elements.animationFpsInput.value = clamp(Number(elements.animationFpsInput.value) || 10, 1, 60);
  if (state.animationPlaying) {
    window.clearTimeout(state.animationTimer);
    scheduleAnimationFrame();
  }
});

window.addEventListener("keydown", (event) => {
  const inputFocused = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.code === "Space" && !inputFocused) {
    state.spacePressed = true;
    updateCursor();
    event.preventDefault();
  }
  if ((event.key === "Delete" || event.key === "Backspace") && !inputFocused) deleteSelectedFrames();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !inputFocused) {
    restoreHistory(state.historyIndex + (event.shiftKey ? 1 : -1));
    event.preventDefault();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y" && !inputFocused) {
    restoreHistory(state.historyIndex + 1);
    event.preventDefault();
  }
});
window.addEventListener("keyup", (event) => {
  if (event.code === "Space") {
    state.spacePressed = false;
    updateCursor();
  }
});

let dragDepth = 0;
elements.dropZone.addEventListener("dragenter", (event) => {
  event.preventDefault();
  dragDepth += 1;
  elements.dropOverlay.classList.add("visible");
});
elements.dropZone.addEventListener("dragover", (event) => event.preventDefault());
elements.dropZone.addEventListener("dragleave", () => {
  dragDepth -= 1;
  if (dragDepth <= 0) elements.dropOverlay.classList.remove("visible");
});
elements.dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  elements.dropOverlay.classList.remove("visible");
  const file = event.dataTransfer.files[0];
  if (file?.name.toLowerCase().endsWith(".spritesplitter")) loadProjectFile(file);
  else loadFile(file);
});

new ResizeObserver(resizeCanvas).observe(elements.stage);
updateRangeLabels();
setControlsEnabled(false);
resizeCanvas();
updateAnimationPanel();
