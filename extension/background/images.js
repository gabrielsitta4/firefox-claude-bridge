export const MAX_IMAGES = 30;

export function createImageStore() {
  const images = new Map();
  let next = 1;

  function add(sessionId, image) {
    const id = `img_${next++}`;
    images.set(id, { sessionId, base64: image.base64, mimeType: image.mimeType });
    if (images.size > MAX_IMAGES) images.delete(images.keys().next().value);
    return id;
  }

  function get(sessionId, id) {
    const image = images.get(id);
    if (!image || image.sessionId !== sessionId) throw new Error(`Unknown imageId "${id}": use an ID printed with a screenshot or zoom taken in this session. Only the last ${MAX_IMAGES} images are kept.`);
    return image;
  }

  return { add, get };
}
