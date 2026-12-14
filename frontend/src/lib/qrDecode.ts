import jsQR from "jsqr";

export interface QrDecodeResult {
  ok: boolean;
  data: string;
  detail: string;
}

export async function decodeQrFromFile(file: File): Promise<QrDecodeResult> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ ok: false, data: "", detail: "Canvas 2D context unavailable." });
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: "attemptBoth",
        });
        if (code && code.data) {
          resolve({ ok: true, data: code.data, detail: `Decoded QR (${canvas.width}x${canvas.height}) via jsQR.` });
        } else {
          resolve({
            ok: false,
            data: "",
            detail: `No valid QR code found in ${file.name}. Ensure the image contains a clear QR code.`,
          });
        }
      } catch (err) {
        resolve({
          ok: false,
          data: "",
          detail: err instanceof Error ? err.message : "Failed to decode QR image.",
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ ok: false, data: "", detail: `Unable to load image ${file.name}.` });
    };
    img.src = url;
  });
}

export function scanQrFromVideoFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const code = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: "dontInvert",
  });
  return code?.data || null;
}
