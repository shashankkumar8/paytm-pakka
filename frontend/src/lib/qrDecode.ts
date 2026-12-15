import jsQR from "jsqr";

export interface DecodedQRResult {
  rawText: string;
  width: number;
  height: number;
}

/**
 * Decode any real uploaded PNG/JPG QR or WhatsApp bait image 100% locally via jsQR.
 */
export async function decodeQrFromImageFile(file: File): Promise<DecodedQRResult | null> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: "attemptBoth",
  });
  bitmap.close();
  if (!decoded || !decoded.data) return null;
  return { rawText: decoded.data.trim(), width: canvas.width, height: canvas.height };
}

/**
 * Capture a single frame from an active HTMLVideoElement and decode via jsQR.
 */
export function decodeQrFromVideoFrame(video: HTMLVideoElement): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = jsQR(imgData.data, imgData.width, imgData.height);
  return decoded?.data ? decoded.data.trim() : null;
}
