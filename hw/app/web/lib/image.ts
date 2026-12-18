/**
 * web/lib/image.ts · ตรวจชนิดรูป (G2) + ย่อภาพก่อนส่งโมเดล (DESIGN §5.2)
 *
 * - sniffImage(buf)        → "jpeg" | "png" | null จาก magic bytes
 *     JPEG = FF D8 FF · PNG = 89 50 4E 47 0D 0A 1A 0A
 * - extKind(filename)      → "jpeg" | "png" | null จากนามสกุล (.jpg .jpeg .png · ไม่สนตัวพิมพ์)
 * - checkUpload(name, buf) → null ถ้าผ่าน G2 · ไม่ผ่าน → { code, message } (ข้อความภาษาไทยสำหรับ submit-error)
 * - targetSize(w, h, size) → ขนาดใหม่ที่ด้านยาว = size รักษาสัดส่วน (2481 × 3508 → 724 × 1024)
 * - resizeForModel(buf, size) → JPEG quality 90 ด้านยาว = image_size (Lanczos) ด้วย sharp
 *     กติกาเดียวกับสคริปต์เทรน/วัดผล/loadgen ที่ใช้ Pillow: resize((round(w·s), round(h·s)), LANCZOS) → RGB → JPEG q90
 */
import sharp from "sharp";

export type ImageKind = "jpeg" | "png";

/** G2: ไม่เกิน 5 × 1024 × 1024 ไบต์ (5,242,880 รับ · 5,242,881 ปฏิเสธ) */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_IMAGE_SIZE = 1024;
export const JPEG_QUALITY = 90;

const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(buf: Uint8Array, magic: readonly number[]): boolean {
  if (buf.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) if (buf[i] !== magic[i]) return false;
  return true;
}

/** ชนิดรูปจาก magic bytes · อย่างอื่น (PDF · GIF · ข้อความ) → null */
export function sniffImage(buf: Uint8Array): ImageKind | null {
  if (startsWith(buf, JPEG_MAGIC)) return "jpeg";
  if (startsWith(buf, PNG_MAGIC)) return "png";
  return null;
}

/** ชนิดรูปจากนามสกุล · .jpg .jpeg → jpeg · .png → png · อื่น ๆ → null */
export function extKind(filename: string): ImageKind | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(filename.trim());
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "jpeg";
  if (ext === "png") return "png";
  return null;
}

export function mimeOf(kind: ImageKind): string {
  return kind === "png" ? "image/png" : "image/jpeg";
}

export interface UploadProblem {
  code: "bad_type" | "too_large" | "empty";
  message: string;
}

/**
 * G2 ของไฟล์เดียว: นามสกุล .jpg/.jpeg/.png · magic bytes ตรงกับนามสกุล · 1 ≤ ขนาด ≤ 5,242,880 ไบต์
 * size = ขนาดที่ผู้ส่งแจ้ง (File.size) ถ้าไม่ส่งใช้ buf.length
 */
export function checkUpload(filename: string, buf: Uint8Array, size: number = buf.length): UploadProblem | null {
  const name = filename || "(ไม่มีชื่อ)";
  const bytes = Math.max(size, buf.length);
  if (bytes > MAX_IMAGE_BYTES) {
    return {
      code: "too_large",
      message: `ไฟล์ ${name} ใหญ่เกิน 5 MB (${bytes.toLocaleString("en-US")} ไบต์ · รับได้ไม่เกิน 5,242,880 ไบต์)`,
    };
  }
  if (bytes === 0) return { code: "empty", message: `ไฟล์ ${name} ว่างเปล่า` };
  const byExt = extKind(name);
  const byMagic = sniffImage(buf);
  if (!byExt || !byMagic || byExt !== byMagic) {
    return { code: "bad_type", message: `ไฟล์ ${name} ไม่ใช่รูป JPG หรือ PNG (รับเฉพาะ .jpg .jpeg .png)` };
  }
  return null;
}

/** ขนาดใหม่ที่ด้านยาว = size รักษาสัดส่วน (ปัดเป็นจำนวนเต็ม อย่างน้อย 1 px) */
export function targetSize(width: number, height: number, size: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error(`bad image dimensions ${width}x${height}`);
  const s = size / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * s)),
    height: Math.max(1, Math.round(height * s)),
  };
}

export interface ResizedImage {
  data: Buffer;
  width: number;
  height: number;
  mime: "image/jpeg";
}

/**
 * ย่อ/ขยายให้ด้านยาว = size (ค่าเริ่ม image_size 1024) ด้วย Lanczos แล้วเข้ารหัส JPEG quality 90
 * ไม่หมุนตาม EXIF (เหมือน Pillow ที่ไม่หมุนเอง) · ตัด alpha ของ PNG (เหมือน Image.convert("RGB"))
 */
export async function resizeForModel(input: Uint8Array, size: number = DEFAULT_IMAGE_SIZE): Promise<ResizedImage> {
  const img = sharp(Buffer.from(input.buffer, input.byteOffset, input.byteLength), { failOn: "none" });
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error("cannot read image size");
  const t = targetSize(meta.width, meta.height, size);
  const data = await img
    .resize({ width: t.width, height: t.height, fit: "fill", kernel: sharp.kernel.lanczos3 })
    .removeAlpha()
    .toColourspace("srgb")
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: "4:2:0" })
    .toBuffer();
  return { data, width: t.width, height: t.height, mime: "image/jpeg" };
}

/** data URL สำหรับ image_url ของ /v1/chat/completions */
export function toDataUrl(data: Uint8Array, mime: string = "image/jpeg"): string {
  return `data:${mime};base64,${Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64")}`;
}
