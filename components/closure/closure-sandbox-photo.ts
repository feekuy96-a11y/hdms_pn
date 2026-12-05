const maxInputBytes = 15 * 1024 * 1024;
const maxPreviewBase64 = Math.floor(64 * 1024 / 3) * 4;

// Re-encoding, rather than uploading the source file, drops EXIF (including GPS).
export async function makeClosurePreview(file: File): Promise<string> {
  if (!/^(image\/(jpeg|png|webp)|)$/.test(file.type) || file.size > maxInputBytes) {
    throw Error("invalid image");
  }
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight ||
        image.naturalWidth * image.naturalHeight > 40_000_000) throw Error("image dimensions");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw Error("canvas unavailable");
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    for (const maxEdge of [768, 560, 384, 256]) {
      const ratio = Math.min(1, maxEdge / longest);
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.8, 0.6, 0.4]) {
        const jpeg = canvas.toDataURL("image/jpeg", quality);
        if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length - 23 <= maxPreviewBase64) return jpeg;
      }
    }
    throw Error("image too large");
  } finally {
    URL.revokeObjectURL(source);
  }
}
