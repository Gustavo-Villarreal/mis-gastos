"""Offline PII scrubber for sample bank statements.

    scrub.py init      create the private folder and an empty terms file
    scrub.py run       scrub every PDF in <private>/raw, then check the results
    scrub.py approve   re-check, ask for confirmation, copy into ./samples

Nothing here uses the network. Console output never contains PII, passwords or
original filenames: problems are reported by line number in terms.txt.
"""

from __future__ import annotations

import argparse
import getpass
import os
import re
import shutil
import sys
import unicodedata
from pathlib import Path

import pymupdf
import pypdf

PROJECT = Path(__file__).resolve().parents[2]
SAMPLES = PROJECT / "samples"

TEMPLATE = """\
# One item per line. Lines starting with # are ignored.
# Accents, capitals, spaces and dashes don't matter.
# For names and addresses, each individual word is scrubbed too.
#
# Add everything that applies:
#   - your full name, as printed on the statement
#   - each line of your address
#   - RFC and CURP
#   - full card number(s), including additional and digital cards
#   - account number, CLABE, customer number
#   - phone numbers and email
#   - names of additional cardholders, and of anyone else on the statement
#   - your employer, if it appears

"""

# Address words too generic to scrub on their own.
COMMON = set(
    "calle avenida col colonia num numero int ext interior exterior piso depto "
    "departamento edificio los las del con por para una uno san santa "
    "ciudad mexico estado municipio delegacion alcaldia".split()
)

MONTH = r"(?:ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)"
DATE = re.compile(
    rf"\d{{1,2}}[-/ ](?:\d{{1,2}}|{MONTH}[a-z]*)[-/ ]\d{{2,4}}|\d{{4}}-\d{{2}}-\d{{2}}", re.I
)

# Identifiers scrubbed even when they are not listed in terms.txt.
PATTERNS = {
    "email": re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"),
    "CURP": re.compile(r"(?<![A-Z0-9])[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d(?![A-Z0-9])", re.I),
    "RFC": re.compile(r"(?<![A-Z0-9])[A-ZÑ&]{3,4}[ -]?\d{6}[ -]?[A-Z0-9]{3}(?![A-Z0-9])", re.I),
    "UUID": re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.I),
    "card": re.compile(r"(?<!\d)\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?!\d)"),
    "masked card": re.compile(r"[*xX•]{2,}[ -]*\d{3,5}(?!\d)"),
    "phone": re.compile(r"(?<!\d)(?:\d{2}[ -]\d{4}[ -]\d{4}|\d{3}[ -]\d{3}[ -]\d{4})(?!\d)"),
    "postal code": re.compile(r"\bC\.?\s?P\.?\s*:?\s*\d{5}(?!\d)", re.I),
    "fiscal postal code": re.compile(r"(?<=Postal de Domicilio Fiscal:)\s*\d{5}", re.I),
    "address or name field": re.compile(r"(?:(?<=Calle:)|(?<=Colonia:)|(?<=Receptor:))\s*\S.*", re.I),
    # BBVA draws the fiscal QR code with a special font instead of an image.
    "unreadable text (QR font)": re.compile("[\ufffd\ue000-\uf8ff]+"),
    "long number": re.compile(r"(?<![\d.,])\d{6,}(?![.,]?\d)"),
    "reference code": re.compile(r"(?<![A-Z0-9])(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{10,}(?![A-Z0-9])", re.I),
    "seal": re.compile(r"(?=\S*[A-Z0-9])[A-Z0-9+/=|]{25,}", re.I),
}


# --- Debit statements: transfers name other people, who are not in terms.txt.
# Inside transfers only these words survive; everything else is blacked out.
# Words that are also given names or surnames (Luz, Paz...) must stay out.
TRANSFER_WORDS = set(
    "spei enviado enviada recibido recibida transferencia traspaso traspasos deposito retiro cajero "
    "automatico sin tarjeta efectivo pago pagos cuenta cuentas de del a al la el en por con y tercero "
    "terceros propia propias propio credito debito tdc tdd nomina prestamo prestamos hipoteca hipotecario "
    "credinomina automotriz domiciliacion domiciliado cargo abono cheque comision comisiones iva interes "
    "intereses devolucion referencia ref aut folio clave rastreo concepto bnet bmovil dimo codi practicaja "
    "ventanilla corresponsal renta mensualidad colegiatura servicio servicios seguro ahorro inversion "
    "apartado apartados saldo oper liq cod descripcion cargos abonos operacion liquidacion fecha "
    "bbva bancomer banamex citibanamex santander banorte hsbc scotiabank inbursa azteca bancoppel "
    "banregio afirme bajio banbajio bansi multiva mifel invex banjercito klar nu stori ual uala hey stp "
    "spin oxxo mercado mxn mn pesos".split()
)
SHORT_DATE = rf"\d{{2}}/{MONTH}"
MOVEMENT_ROW = re.compile(rf"^\s*{SHORT_DATE}\b", re.I)
TWO_DATES = re.compile(rf"^\s*{SHORT_DATE}\s+{SHORT_DATE}\b", re.I)
TRANSFER_ROW = re.compile(
    r"spei|transfer|traspaso|tercero|enviad|recibid|deposito|nomina|cheque|retiro|prestamo|dimo|codi\b|abono", re.I
)
AMOUNT = re.compile(r"(?<![\d.,])\d{1,3}(?:,\d{3})*\.\d{2}(?!\d)|(?<![\d.,])\d+\.\d{2}(?!\d)")


class ScrubError(Exception):
    """A problem whose message is safe to show on screen."""


def norm(text: str) -> str:
    """Lowercase, without accents, spaces or punctuation."""
    text = unicodedata.normalize("NFKD", text).casefold()
    return "".join(c for c in text if c.isalnum())


# --------------------------------------------------------------------- terms


class Term:
    def __init__(self, line_no: int, raw: str):
        self.line_no = line_no
        self.full = norm(raw)
        words = [norm(w) for w in re.split(r"[\s,;.]+", raw)]
        self.words = {w for w in words if len(w) >= 3 and w not in COMMON}
        digits = re.sub(r"\D", "", raw)
        # Statements often print only the end of a card or account number.
        if len(digits) >= 8 and len(digits) >= len(self.full) - 2:
            self.words |= {digits[-4:], digits[-5:]}
        if len(self.full) < 5:
            self.words.add(self.full)

    @property
    def substring(self) -> str | None:
        """Long values match anywhere; short ones only as whole words."""
        return self.full if len(self.full) >= 5 else None


def load_terms(private: Path) -> list[Term]:
    path = private / "terms.txt"
    if not path.exists():
        raise ScrubError("terms.txt not found. Run 'init' first.")
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except UnicodeDecodeError:
        raise ScrubError("terms.txt must be saved as UTF-8.") from None
    terms = [
        Term(i, s.strip())
        for i, s in enumerate(lines, 1)
        if s.strip() and not s.lstrip().startswith("#")
    ]
    empty = [t.line_no for t in terms if len(t.full) < 3]
    if empty:
        raise ScrubError(f"terms.txt: too short to match safely, line(s) {empty}.")
    if len(terms) < 3:
        raise ScrubError("terms.txt has fewer than 3 items. Fill it in first.")
    return terms


# ------------------------------------------------------------------ matching


def page_lines(page) -> list[list[tuple[str, tuple]]]:
    """Every text line as (character, bbox) pairs, including off-page text."""
    flags = pymupdf.TEXT_PRESERVE_WHITESPACE
    raw = page.get_text("rawdict", flags=flags, clip=pymupdf.INFINITE_RECT())
    lines = []
    for block in raw["blocks"]:
        for line in block.get("lines", []):
            chars = [(c["c"], c["bbox"]) for s in line["spans"] for c in s["chars"]]
            if chars:
                lines.append(chars)
    return lines


def find_terms(lines, terms) -> dict[int, set[tuple[int, int]]]:
    """Map terms.txt line number -> matched (line, char) positions."""
    hits: dict[int, set] = {}
    by_row = sorted(
        range(len(lines)), key=lambda i: (round(lines[i][0][1][3] / 3), lines[i][0][1][0])
    )
    # Try file order and visual order, so split and wrapped values both match.
    for order in (range(len(lines)), by_row):
        text, where = [], []
        for li in order:
            for ci, (ch, _) in enumerate(lines[li]):
                for n in norm(ch):
                    text.append(n)
                    where.append((li, ci))
        joined = "".join(text)
        for t in terms:
            if not t.substring:
                continue
            start = joined.find(t.substring)
            while start >= 0:
                span = where[start : start + len(t.substring)]
                hits.setdefault(t.line_no, set()).update(span)
                start = joined.find(t.substring, start + 1)

    for li, line in enumerate(lines):
        text = "".join(ch if len(ch) == 1 else " " for ch, _ in line)
        for m in re.finditer(r"[^\W_]+", text):
            # Never treat part of an amount such as 1,234.00 as a whole word.
            before, after = text[: m.start()], text[m.end() :]
            if m.group().isdigit() and (
                re.search(r"\d[.,]$", before) or re.match(r"[.,]\d", after)
            ):
                continue
            word = norm(m.group())
            for t in terms:
                if word in t.words:
                    span = {(li, ci) for ci in range(m.start(), m.end())}
                    hits.setdefault(t.line_no, set()).update(span)
    return hits


def find_patterns(lines) -> dict[str, set[tuple[int, int]]]:
    hits: dict[str, set] = {}
    for li, line in enumerate(lines):
        text = "".join(ch if len(ch) == 1 else " " for ch, _ in line)
        dates = [m.span() for m in DATE.finditer(text)]
        for name, pattern in PATTERNS.items():
            for m in pattern.finditer(text):
                if any(a <= m.start() and m.end() <= b for a, b in dates):
                    continue
                span = {(li, ci) for ci in range(m.start(), m.end())}
                hits.setdefault(name, set()).update(span)
    return hits


def visual_rows(lines) -> list[list[int]]:
    """Group line numbers that sit at the same height, top to bottom."""
    middle = lambda li: (lines[li][0][1][1] + lines[li][0][1][3]) / 2
    rows: list[list[int]] = []
    for li in sorted(range(len(lines)), key=middle):
        if rows and abs(middle(rows[-1][0]) - middle(li)) <= 3:
            rows[-1].append(li)
        else:
            rows.append([li])
    for row in rows:
        row.sort(key=lambda li: lines[li][0][1][0])
    return rows


def line_text(line) -> str:
    return "".join(ch if len(ch) == 1 else " " for ch, _ in line)


def row_text(lines, row) -> str:
    return " ".join(line_text(lines[li]).strip() for li in row)


def statement_kind(doc) -> str:
    """'credit' or 'debit'. Any other layout is refused rather than half scrubbed."""
    credit = debit = False
    for page in doc:
        lines = page_lines(page)
        texts = [row_text(lines, row) for row in visual_rows(lines)]
        credit |= any("desglosedemovimientos" in norm(t) for t in texts)
        debit |= any(TWO_DATES.match(t) for t in texts)
    if credit == debit:
        raise ScrubError("this statement's layout is not recognised, so it can't be scrubbed safely yet.")
    return "credit" if credit else "debit"


def find_transfer_details(lines) -> dict[str, set[tuple[int, int]]]:
    """In a debit statement's movements, everything that isn't known to be safe."""
    rows = visual_rows(lines)
    texts = [row_text(lines, row) for row in rows]
    header = next((i for i, t in enumerate(texts) if re.search(r"\bOPER\b.*\bLIQ\b", t, re.I)), None)
    if header is None and not any(MOVEMENT_ROW.match(t) for t in texts):
        return {}
    hits: set[tuple[int, int]] = set()
    for i in range(0 if header is None else header + 1, len(rows)):
        if re.search(r"total\s+(de\s+movimientos|importe)", texts[i], re.I):
            break
        # A purchase keeps its merchant. Extra lines and transfers do not get
        # the benefit of the doubt.
        if MOVEMENT_ROW.match(texts[i]) and not TRANSFER_ROW.search(texts[i]):
            continue
        for li in rows[i]:
            text = line_text(lines[li])
            safe = [m.span() for p in (AMOUNT, re.compile(SHORT_DATE, re.I), DATE) for m in p.finditer(text)]
            for m in re.finditer(r"[^\W_]+", text):
                if any(a <= m.start() and m.end() <= b for a, b in safe) or norm(m.group()) in TRANSFER_WORDS:
                    continue
                hits.update((li, ci) for ci in range(m.start(), m.end()))
    return {"transfer detail": hits} if hits else {}


def find_private(lines, kind: str) -> dict[str, set[tuple[int, int]]]:
    hits = find_patterns(lines)
    if kind == "debit":
        hits.update(find_transfer_details(lines))
    return hits


def merge_runs(lines, marked) -> list[tuple[int, int, int]]:
    """Join matches on a line that have only spaces or punctuation between them."""
    runs: list[tuple[int, int, int]] = []
    for li, ci in sorted(marked):
        if runs and runs[-1][0] == li:
            _, start, end = runs[-1]
            if not norm("".join(ch for ch, _ in lines[li][end + 1 : ci])):
                runs[-1] = (li, start, ci)
                continue
        runs.append((li, ci, ci))
    return runs


# ----------------------------------------------------------------- scrubbing


def open_pdf(path: Path, label: str):
    try:
        doc = pymupdf.open(path)
    except Exception:
        raise ScrubError(f"{label}: could not be opened as a PDF.") from None
    if doc.needs_pass:
        for _ in range(3):
            if doc.authenticate(getpass.getpass(f"{label} password (hidden): ")):
                break
        else:
            raise ScrubError(f"{label}: wrong password.")
    return doc


def scrub(src: Path, dst: Path, terms: list[Term], label: str) -> tuple[set[int], str]:
    """Write a scrubbed copy. Returns the terms.txt lines found and the statement kind."""
    doc = open_pdf(src, label)
    if not any(page.get_text().strip() for page in doc):
        raise ScrubError(f"{label}: no readable text (scanned?). Not supported.")
    kind = statement_kind(doc)
    found: set[int] = set()
    counts: dict[str, int] = {}

    for page in doc:
        for annot in list(page.annots() or []):
            page.delete_annot(annot)
        for widget in list(page.widgets() or []):
            page.delete_widget(widget)

        lines = page_lines(page)
        if not any(ch.strip() for line in lines for ch, _ in line):
            raise ScrubError(
                f"{label}: page {page.number + 1} has no readable text (scanned?). Not supported."
            )

        # Drop every picture and drawing: logos, QR codes and barcodes.
        page.add_redact_annot(page.rect, fill=False)
        page.apply_redactions(
            images=pymupdf.PDF_REDACT_IMAGE_REMOVE,
            graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
            text=pymupdf.PDF_REDACT_TEXT_NONE,
        )

        term_hits = find_terms(lines, terms)
        pattern_hits = find_private(lines, kind)
        found |= term_hits.keys()
        for name, where in pattern_hits.items():
            counts[name] = counts.get(name, 0) + len({li for li, _ in where})

        marked = set().union(*term_hits.values(), *pattern_hits.values())
        runs = merge_runs(lines, marked)
        for li, ci in ((li, ci) for li, a, b in runs for ci in range(a, b + 1)):
            x0, y0, x1, y1 = lines[li][ci][1]
            # Aim at the middle of each character so its neighbours survive.
            dx, dy = (x1 - x0) * 0.25, (y1 - y0) * 0.3
            page.add_redact_annot(
                pymupdf.Rect(x0 + dx, y0 + dy, x1 - dx, y1 - dy), fill=False
            )
        if marked:
            page.apply_redactions(
                images=pymupdf.PDF_REDACT_IMAGE_NONE,
                graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                text=pymupdf.PDF_REDACT_TEXT_REMOVE,
            )
        # One solid bar per run: a box per letter would reveal letter widths.
        for li, a, b in runs:
            bar = pymupdf.Rect(lines[li][a][1])
            for _, bbox in lines[li][a : b + 1]:
                bar |= pymupdf.Rect(bbox)
            page.draw_rect(bar, color=None, fill=(0, 0, 0))

    # Copy only the pages into a new file. Metadata, attachments, bookmarks,
    # forms, scripts and document structure are left behind.
    clean = pymupdf.open()
    clean.insert_pdf(doc, links=False, annots=False, widgets=False)
    for page in clean:
        for key in ("Metadata", "PieceInfo", "AA", "Thumb", "StructParents"):
            if clean.xref_get_key(page.xref, key)[0] != "null":
                clean.xref_set_key(page.xref, key, "null")
    clean.set_metadata({})
    clean.del_xml_metadata()
    clean.save(dst, garbage=4, clean=True, deflate=True)
    clean.close()
    doc.close()

    if counts:
        summary = ", ".join(f"{n} {k}" for k, n in sorted(counts.items()))
        print(f"  Also removed automatically: {summary}")
    return found, kind


# ------------------------------------------------------------------ checking


def raw_views(doc):
    """Every object and decompressed stream, decoded in the likely ways."""
    for xref in range(1, doc.xref_length()):
        try:
            chunks = [doc.xref_object(xref).encode("utf-8", "ignore")]
            if doc.xref_is_stream(xref):
                chunks.append(doc.xref_stream(xref) or b"")
        except Exception:
            raise ScrubError(f"object {xref} could not be inspected.") from None
        for data in chunks:
            yield data.decode("latin-1")
            yield data.decode("utf-8", "ignore")
            yield data.decode("utf-16-be", "ignore")
            yield data[1:].decode("utf-16-be", "ignore")
            for m in re.finditer(rb"<([0-9A-Fa-f\s]{8,})>", data):
                digits = re.sub(rb"\s", b"", m.group(1)).decode()
                blob = bytes.fromhex(digits + "0" * (len(digits) % 2))
                yield blob.decode("latin-1")
                yield blob.decode("utf-16-be", "ignore")


def check(path: Path, terms: list[Term], kind: str) -> list[str]:
    """Return the problems found in a scrubbed PDF. Empty means it passed."""
    problems: list[str] = []
    doc = pymupdf.open(path)

    for page in doc:
        n = page.number + 1
        lines = page_lines(page)
        problems += [f"page {n}: terms.txt line {k} still present" for k in find_terms(lines, terms)]
        problems += [f"page {n}: {k} still present" for k in find_private(lines, kind)]
        if page.get_images(full=True):
            problems.append(f"page {n}: contains images")
        if page.first_annot or page.first_widget or page.get_links():
            problems.append(f"page {n}: contains annotations, links or form fields")

    if any(v for k, v in doc.metadata.items() if k not in ("format", "encryption")):
        problems.append("metadata is not empty")
    if doc.get_xml_metadata():
        problems.append("XMP metadata is not empty")
    if doc.embfile_count():
        problems.append("contains attachments")
    if doc.get_toc():
        problems.append("contains bookmarks")

    in_raw: set[int] = set()
    for view in raw_views(doc):
        flat = norm(view)
        in_raw |= {t.line_no for t in terms if t.substring and t.substring in flat}
    problems += [f"raw PDF data: terms.txt line {k} still present" for k in sorted(in_raw)]
    doc.close()

    # Second opinion from an unrelated PDF library.
    for i, page in enumerate(pypdf.PdfReader(path).pages, 1):
        flat = norm(page.extract_text() or "")
        problems += [
            f"page {i} (second reader): terms.txt line {t.line_no} still present"
            for t in terms
            if t.substring and t.substring in flat
        ]
    return problems


def write_review(path: Path, out: Path) -> None:
    doc = pymupdf.open(path)
    parts = []
    for page in doc:
        parts.append(f"===== PAGE {page.number + 1} =====")
        parts += ["".join(c for c, _ in line) for line in page_lines(page)]
    doc.close()
    out.write_text("\n".join(parts), encoding="utf-8")


# ------------------------------------------------------------------ commands


def cmd_init(private: Path) -> int:
    for d in (private / "raw", private / "out"):
        d.mkdir(parents=True, exist_ok=True)
    terms = private / "terms.txt"
    if not terms.exists():
        terms.write_text(TEMPLATE, encoding="utf-8")
    print(f"Private folder ready: {private}")
    print("  1. Put the original PDF in the 'raw' folder")
    print("  2. Fill in terms.txt")
    return 0


def cmd_run(private: Path) -> int:
    terms = load_terms(private)
    sources = sorted((private / "raw").glob("*.pdf"))
    if not sources:
        raise ScrubError("No PDF found in the 'raw' folder.")
    out = private / "out"
    out.mkdir(exist_ok=True)
    for old in out.glob("sample-*"):
        old.unlink()

    failed = False
    found: set[int] = set()
    kinds: dict[str, int] = {}
    for i, src in enumerate(sources, 1):
        label = f"statement {i} of {len(sources)}"
        print(f"{label}:")
        tmp = out / f"sample-{i}.unchecked"
        try:
            hits, kind = scrub(src, tmp, terms, label)
            found |= hits
            problems = check(tmp, terms, kind)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
        if problems:
            failed = True
            tmp.unlink()
            print("  FAIL - no output kept:")
            for p in problems:
                print(f"    - {p}")
            continue
        kinds[kind] = kinds.get(kind, 0) + 1
        name = f"sample-{kind}-{kinds[kind]}"
        tmp.replace(out / f"{name}.pdf")
        write_review(out / f"{name}.pdf", out / f"{name}-remaining-text.txt")
        print(f"  {name}: PASS - none of your terms or the known ID patterns remain")

    missing = [t.line_no for t in terms if t.line_no not in found]
    if missing:
        print(f"\nCHECK THESE: terms.txt line(s) {missing} were never found.")
        print("Either they aren't on the statement, or they are written differently there.")
    if not failed:
        print(f"\nNow review the files in {out}")
        print("Read every line of the 'remaining-text' file: it also shows invisible text.")
    return 1 if failed else 0


def cmd_approve(private: Path) -> int:
    terms = load_terms(private)
    files = sorted((private / "out").glob("sample-*.pdf"))
    if not files:
        raise ScrubError("Nothing to approve. Use 'run' first.")
    for f in files:
        if check(f, terms, f.stem.split("-")[1]):
            raise ScrubError(f"{f.stem} no longer passes. Use 'run' again.")
    print(f"{len(files)} file(s) pass. Approving copies them to the project, where Claude can read them.")
    if input("Have you read all the remaining text yourself? Type YES to approve: ").strip() != "YES":
        print("Not approved. Nothing was copied.")
        return 1
    SAMPLES.mkdir(exist_ok=True)
    for f in files:
        shutil.copyfile(f, SAMPLES / f.name)
    print(f"Copied to {SAMPLES}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline PII scrubber for sample statements")
    parser.add_argument("command", choices=["init", "run", "approve"])
    parser.add_argument("--private", type=Path, default=Path.home() / "BankPrivate")
    args = parser.parse_args()
    private = args.private.resolve()
    if private == PROJECT or PROJECT in private.parents:
        print("ERROR: the private folder must be outside the project.")
        return 2
    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    commands = {"init": cmd_init, "run": cmd_run, "approve": cmd_approve}
    try:
        return commands[args.command](private)
    except ScrubError as e:
        print(f"ERROR: {e}")
    except Exception as e:
        # The message could quote document text, so show only the type and place.
        tb = e.__traceback__
        while tb.tb_next:
            tb = tb.tb_next
        place = f"{os.path.basename(tb.tb_frame.f_code.co_filename)}:{tb.tb_lineno}"
        print(f"ERROR: unexpected {type(e).__name__} at {place}")
    return 2


if __name__ == "__main__":
    sys.exit(main())
