import { targetSize, toCssPoint } from "./geometry.js";

const MAX_BASE64 = 1_398_100;
export const SIZE_WAIT_MS = 2000;
export const MAX_PAGE_SIDE = 16_000;
const SIZE_POLL_MS = 50;
const clampScale = (scale) => Math.min(1, Math.max(0.1, Number(scale) || 1));
const base64Of = (dataUrl) => dataUrl.slice(dataUrl.indexOf(",") + 1);

export function createCapture({ api, content, sizeWaitMs = SIZE_WAIT_MS }) {
  const frames = new Map();

  async function viewportOf(tabId) {
    try {
      return await content.call(tabId, 0, "input.viewport");
    } catch {
      const { width, height } = await api.tabs.get(tabId);
      return { width, height, dpr: 1, scrollX: 0, scrollY: 0, pageWidth: width, pageHeight: height };
    }
  }

  async function sizedViewport(tabId) {
    const deadline = Date.now() + sizeWaitMs;
    for (;;) {
      const vp = await viewportOf(tabId);
      if (vp.width > 0 && vp.height > 0) return vp;
      if (Date.now() >= deadline) throw new Error(`Tab ${tabId} has no size yet; try the screenshot again.`);
      await new Promise((resolve) => setTimeout(resolve, SIZE_POLL_MS));
    }
  }

  async function withIndicatorHidden(tabId, fn) {
    await content.call(tabId, 0, "indicator.suspend").catch(() => {});
    try {
      return await fn();
    } finally {
      await content.call(tabId, 0, "indicator.resume").catch(() => {});
    }
  }

  async function captureJpeg(tabId, details) {
    for (let quality = 75; ; quality -= 10) {
      const dataUrl = await api.tabs.captureTab(tabId, { format: "jpeg", quality, ...details });
      if (base64Of(dataUrl).length <= MAX_BASE64 || quality <= 25) return dataUrl;
    }
  }

  async function screenshot(tabId, { scale = 1 } = {}) {
    const vp = await sizedViewport(tabId);
    const frame = targetSize(vp.width, vp.height);
    const s = clampScale(scale);
    const width = Math.max(1, Math.round(frame.width * s));
    const height = Math.max(1, Math.round(frame.height * s));
    // ImageDetails.scale is relative to CSS pixels, so this renders directly at the target size.
    const dataUrl = await withIndicatorHidden(tabId, () => captureJpeg(tabId, { scale: width / vp.width }));
    frames.set(tabId, { cssW: vp.width, cssH: vp.height, shotW: frame.width, shotH: frame.height });
    return { base64: base64Of(dataUrl), mimeType: "image/jpeg", width, height, frame };
  }

  async function fullPage(tabId, { scale = 1 } = {}) {
    const vp = await sizedViewport(tabId);
    const page = { width: Math.min(Math.max(vp.pageWidth, vp.width), MAX_PAGE_SIDE), height: Math.min(Math.max(vp.pageHeight, vp.height), MAX_PAGE_SIDE) };
    const target = targetSize(page.width, page.height);
    const s = clampScale(scale);
    const width = Math.max(1, Math.round(target.width * s));
    const height = Math.max(1, Math.round(target.height * s));
    const dataUrl = await withIndicatorHidden(tabId, () => captureJpeg(tabId, { rect: { x: 0, y: 0, ...page }, scale: width / page.width }));
    return { base64: base64Of(dataUrl), mimeType: "image/jpeg", width, height, page, cut: vp.pageWidth > page.width || vp.pageHeight > page.height };
  }

  function toCss(tabId, [x, y]) {
    const frame = frames.get(tabId);
    return frame ? toCssPoint(frame, Number(x), Number(y)) : { x: Number(x), y: Number(y) };
  }

  async function zoom(tabId, region, { scale = 1 } = {}) {
    const [x0, y0, x1, y1] = region;
    const a = toCss(tabId, [x0, y0]);
    const b = toCss(tabId, [x1, y1]);
    const rect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
    if (rect.width < 1 || rect.height < 1) throw new Error("zoom: region must have a positive width and height");
    const vp = await viewportOf(tabId);
    const target = targetSize(rect.width * vp.dpr, rect.height * vp.dpr);
    const s = clampScale(scale);
    const width = Math.max(1, Math.round(target.width * s));
    const height = Math.max(1, Math.round(target.height * s));
    const dataUrl = await withIndicatorHidden(tabId, () => api.tabs.captureTab(tabId, {
      format: "png",
      rect: { x: rect.x + vp.scrollX, y: rect.y + vp.scrollY, width: rect.width, height: rect.height },
      scale: width / rect.width,
    }));
    return { base64: base64Of(dataUrl), mimeType: "image/png", width, height };
  }

  return { screenshot, fullPage, zoom, toCss };
}
