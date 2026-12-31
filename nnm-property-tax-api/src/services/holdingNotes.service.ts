/**
 * Holding notes (migration 234): the counter operator and the agency operator attach comments - with a PDF if any - to
 * a holding for future reference, while taking a payment or otherwise. Kept for ever; every official sees them.
 */
import fs from "node:fs";
import path from "node:path";
import { pool } from "../config/db";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";
import { MAX_PDF_BYTES, uploadLimitMessage } from "../utils/uploadLimits";

export async function addHoldingNote(
  holdingNo: string,
  by: { username: string; name: string; role: "operator" | "agency_operator" },
  input: { comments: string; pdfBase64Data?: string | null; pdfName?: string | null; receiptNo?: string | null },
) {
  const comments = input.comments.trim();
  if (comments.length < 3) throw ApiError.badRequest("Write the comments (at least a few words).");
  const { rows: h } = await pool.query<{ holding_no: string }>(`SELECT holding_no FROM properties WHERE upper(holding_no) = upper($1)`, [
    holdingNo,
  ]);
  if (!h[0]) throw ApiError.notFound("Holding not found.");
  let pdfPath: string | null = null;
  if (input.pdfBase64Data) {
    const buffer = Buffer.from(input.pdfBase64Data, "base64");
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw ApiError.badRequest("Only a PDF can be attached.");
    if (buffer.length > MAX_PDF_BYTES) throw ApiError.badRequest(uploadLimitMessage("application/pdf", buffer.length));
    pdfPath = path.join("holding-notes", `${h[0].holding_no.replace(/[^A-Za-z0-9-]/g, "_")}-${Date.now()}.pdf`);
    const full = path.join(env.PHOTO_UPLOAD_DIR, pdfPath);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, buffer);
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO holding_notes (holding_no, comments, pdf_path, pdf_name, receipt_no, added_by_username, added_by_name, added_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::int, holding_no, comments, pdf_name, receipt_no, added_by_name, added_by_role, added_at`,
      [
        h[0].holding_no,
        comments,
        pdfPath,
        pdfPath ? input.pdfName?.trim().slice(0, 255) || "document.pdf" : null,
        input.receiptNo?.trim() || null,
        by.username,
        by.name,
        by.role,
      ],
    );
    return rows[0];
  } catch (e) {
    if (pdfPath) await fs.promises.unlink(path.join(env.PHOTO_UPLOAD_DIR, pdfPath)).catch(() => undefined);
    throw e;
  }
}

export async function listHoldingNotes(holdingNo: string) {
  const { rows } = await pool.query(
    `SELECT id::int, holding_no, comments, (pdf_path IS NOT NULL) AS has_pdf, pdf_name, receipt_no, added_by_name, added_by_role, added_at
       FROM holding_notes WHERE upper(holding_no) = upper($1) ORDER BY added_at DESC`,
    [holdingNo],
  );
  return rows;
}

export async function holdingNotePdf(holdingNo: string, id: number): Promise<{ full: string; name: string }> {
  const { rows } = await pool.query<{ pdf_path: string | null; pdf_name: string | null }>(
    `SELECT pdf_path, pdf_name FROM holding_notes WHERE id = $1 AND upper(holding_no) = upper($2)`,
    [id, holdingNo],
  );
  if (!rows[0]?.pdf_path) throw ApiError.notFound("No PDF with this note.");
  const base = path.resolve(env.PHOTO_UPLOAD_DIR);
  const full = path.resolve(base, rows[0].pdf_path);
  if (!full.startsWith(base + path.sep) || !fs.existsSync(full)) throw ApiError.notFound("PDF file not found.");
  return { full, name: rows[0].pdf_name ?? "document.pdf" };
}
