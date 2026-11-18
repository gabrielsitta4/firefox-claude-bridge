import { GIFEncoder, applyPalette, quantize } from "../vendor/gifenc/index.js";

export const DEFAULT_GIF_OPTIONS = { showClickIndicators: true, showDragPaths: true, showActionLabels: true, showProgressBar: true, showWatermark: true, quality: 10 };
export const MIN_DELAY_MS = 400;
export const MAX_DELAY_MS = 3000;
export const LAST_DELAY_MS = 2000;
const ORANGE = "#d97706";
const RED = "#dc2626";

export function frameDelays(frames) {
  return frames.map((frame, i) => (i === frames.length - 1 ? LAST_DELAY_MS : Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, frames[i + 1].at - frame.at))));
}

export function samplePixels(rgba, quality) {
  const step = Math.min(30, Math.max(1, Math.round(Number(quality) || DEFAULT_GIF_OPTIONS.quality)));
  if (step === 1) return rgba;
  const count = Math.ceil(rgba.length / 4 / step);
  const sample = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) sample.set(rgba.subarray(i * step * 4, i * step * 4 + 4), i * 4);
  return sample;
}

function bytesOf(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function drawLabel(ctx, text) {
  ctx.font = "bold 14px sans-serif";
  const width = ctx.measureText(text).width + 16;
  ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
  ctx.fillRect(8, 8, width, 24);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 16, 20);
}

function drawArrow(ctx, [x0, y0], [x1, y1]) {
  const angle = Math.atan2(y1 - y0, x1 - x0);
  ctx.strokeStyle = RED;
  ctx.fillStyle = RED;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - 12 * Math.cos(angle - 0.4), y1 - 12 * Math.sin(angle - 0.4));
  ctx.lineTo(x1 - 12 * Math.cos(angle + 0.4), y1 - 12 * Math.sin(angle + 0.4));
  ctx.closePath();
  ctx.fill();
}

function drawOverlays(ctx, frame, index, total, options, width, height) {
  const k = width / frame.frame.width;
  const at = ([x, y]) => [x * k, y * k];
  if (options.showClickIndicators && frame.click) {
    const [x, y] = at(frame.click);
    ctx.fillStyle = "rgba(217, 119, 6, 0.35)";
    ctx.strokeStyle = ORANGE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  if (options.showDragPaths && frame.drag) drawArrow(ctx, at(frame.drag.from), at(frame.drag.to));
  if (options.showActionLabels && frame.label) drawLabel(ctx, frame.label);
  if (options.showWatermark) {
    ctx.font = "12px sans-serif";
    const mark = "firefox-claude-bridge";
    const markWidth = ctx.measureText(mark).width + 12;
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(width - markWidth - 6, height - 28, markWidth, 18);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(mark, width - markWidth, height - 19);
  }
  if (options.showProgressBar) {
    ctx.fillStyle = ORANGE;
    ctx.fillRect(0, height - 4, (width * (index + 1)) / total, 4);
  }
}

export async function renderGif(frames, options = {}, { doc = globalThis.document } = {}) {
  if (!frames.length) throw new Error("No frames to export");
  const settings = { ...DEFAULT_GIF_OPTIONS, ...options };
  const { width, height } = frames[0];
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const encoder = GIFEncoder();
  const delays = frameDelays(frames);
  for (const [i, frame] of frames.entries()) {
    const bitmap = await createImageBitmap(new Blob([bytesOf(frame.base64)], { type: frame.mimeType }));
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    drawOverlays(ctx, frame, i, frames.length, settings, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    const palette = quantize(samplePixels(data, settings.quality), 256);
    encoder.writeFrame(applyPalette(data, palette), width, height, { palette, delay: delays[i] });
  }
  encoder.finish();
  return encoder.bytes();
}
