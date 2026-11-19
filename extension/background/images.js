export const MAX_IMAGES = 30;

export function createImageStore() {
  const sessions = new Map();
  let next = 1;

  function add(sessionId, image) {
    const id = `img_${next++}`;
    const images = sessions.get(sessionId) ?? new Map();
    sessions.set(sessionId, images);
    images.set(id, { base64: image.base64, mimeType: image.mimeType });
    if (images.size > MAX_IMAGES) images.delete(images.keys().next().value);
    return id;
  }

  function get(sessionId, id) {
    const image = sessions.get(sessionId)?.get(id);
    if (!image) throw new Error(`Unknown imageId "${id}": use an ID printed with a screenshot or zoom taken in this session. Only the last ${MAX_IMAGES} images are kept.`);
    return image;
  }

  return { add, get, clear: (sessionId) => sessions.delete(sessionId) };
}
