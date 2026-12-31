import type { Row } from "./types";

export interface TextPiece { x: number; y: number; width: number; size: number; text: string }

/** Rebuild visual lines from the loose text fragments of one PDF page. */
export function toRows(pieces: TextPiece[]): Row[] {
  const sorted = pieces.filter((p) => p.text.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; pieces: TextPiece[] }[] = [];
  for (const piece of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - piece.y) <= 2.5) line.pieces.push(piece);
    else lines.push({ y: piece.y, pieces: [piece] });
  }
  return lines.map(({ pieces: line }) => {
    line.sort((a, b) => a.x - b.x);
    let text = "";
    let end = -Infinity;
    for (const p of line) {
      if (p.x - end > p.size * 0.12) text += " ";
      text += p.text;
      end = p.x + p.width;
    }
    return {
      cells: line.map((p) => ({ x: p.x, end: p.x + p.width, text: p.text.trim() })),
      text: text.replace(/\s+/g, " ").trim(),
    };
  });
}
