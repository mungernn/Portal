/**
 * Photo of the holding taken when the agency operator collects holding tax (migration 233). It is mandatory before
 * the payment is accepted - except for a government office building - and is kept with the receipt for ever.
 */
import fs from "node:fs";
import path from "node:path";
import { pool } from "../config/db";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";
import { photoOrDocumentExt } from "../utils/uploadLimits";

/** Writes the photo (an image only - no PDF) and returns its path under PHOTO_UPLOAD_DIR. */
export async function savePaymentPhoto(holdingNo: string, base64Data: string, mimeType: string): Promise<string> {
  const buffer = Buffer.from(base64Data, "base64");
  if (!buffer.length) throw ApiError.badRequest("The photo of the holding is empty - take it again.");
  const ext = photoOrDocumentExt(mimeType, buffer, false);
  // The content must really be a JPEG / PNG image, not just be called one.
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!jpeg && !png) throw ApiError.badRequest("That file is not a photo - take the photo of the holding again.");
  const safe = holdingNo.replace(/[^A-Za-z0-9-]/g, "_");
  const relativePath = path.join("payment-holding-photos", `${safe}-${Date.now()}.${ext}`);
  const fullPath = path.join(env.PHOTO_UPLOAD_DIR, relativePath);
  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.promises.writeFile(fullPath, buffer);
  return relativePath;
}

export async function discardPaymentPhoto(relativePath: string): Promise<void> {
  await fs.promises.unlink(path.join(env.PHOTO_UPLOAD_DIR, relativePath)).catch(() => undefined);
}

export async function recordPaymentPhoto(
  receiptNo: string,
  holdingNo: string,
  relativePath: string,
  by: { username: string; name: string },
) {
  await pool.query(
    `INSERT INTO payment_holding_photos (receipt_no, holding_no, photo_path, taken_by_username, taken_by_name) VALUES ($1, $2, $3, $4, $5)`,
    [receiptNo, holdingNo, relativePath, by.username, by.name],
  );
}

/** The photo file of a receipt, for viewing. */
export async function paymentPhotoFile(receiptNo: string): Promise<{ fullPath: string; takenBy: string; takenAt: Date }> {
  const { rows } = await pool.query<{ photo_path: string; taken_by_name: string; taken_at: Date }>(
    `SELECT photo_path, taken_by_name, taken_at FROM payment_holding_photos WHERE receipt_no = $1`,
    [receiptNo],
  );
  if (!rows[0]) throw ApiError.notFound("No holding photo was taken with this receipt.");
  const base = path.resolve(env.PHOTO_UPLOAD_DIR);
  const fullPath = path.resolve(base, rows[0].photo_path);
  if (!fullPath.startsWith(base + path.sep)) throw ApiError.notFound("Photo not found.");
  return { fullPath, takenBy: rows[0].taken_by_name, takenAt: rows[0].taken_at };
}
