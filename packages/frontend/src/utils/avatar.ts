/**
 * Scales and center-crops an uploaded image file to a compact square avatar
 * encoded as JPEG (universally supported by vCard 3.0 / CardDAV clients, browsers,
 * and Electron) with a small payload size suitable for live sync.
 */
export async function resizeImageFileToDataUrl(file: File, maxSize = 256): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode the selected image.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (side <= 0) {
      throw new Error('Image dimensions are invalid.');
    }

    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);
    const target = Math.min(maxSize, side);

    const canvas = document.createElement('canvas');
    canvas.width = target;
    canvas.height = target;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is not available.');
    }

    // Neutral backdrop so transparent PNGs/WebPs do not get black edges in JPEG
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(0, 0, target, target);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    if (dataUrl.length > 320_000) {
      return canvas.toDataURL('image/jpeg', 0.7);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
