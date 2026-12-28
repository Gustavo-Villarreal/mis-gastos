import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { toRows, type TextPiece } from "./rows";
import type { Row } from "./types";

export class PasswordNeeded extends Error {
  constructor(readonly wrong: boolean) {
    super("password");
  }
}

/** Read the text of a PDF held in memory. Nothing is written or sent anywhere. */
export async function readPdf(data: Uint8Array, password?: string): Promise<Row[]> {
  const task = getDocument({ data, password, disableFontFace: true, verbosity: 0 });
  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (e) {
    if ((e as Error).name === "PasswordException") throw new PasswordNeeded(password !== undefined);
    throw e;
  }
  try {
    const rows: Row[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const top = page.getViewport({ scale: 1 }).height;
      const content = await page.getTextContent();
      const pieces: TextPiece[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        pieces.push({
          x: item.transform[4], y: top - item.transform[5], width: item.width,
          size: Math.abs(item.transform[3]) || item.height || 8, text: item.str,
        });
      }
      rows.push(...toRows(pieces));
    }
    return rows;
  } finally {
    await task.destroy();
  }
}
