"""Tests for scrub.py. Every person, ID and number here is invented."""

import pymupdf
import pytest

import scrub

NAME = "JOSÉ ÁNGEL PRUEBA FICTICIO"
CARD = "4000 1234 5678 9010"
TERMS = f"""\
{NAME}
Calle Inventada 742
Colonia Imaginaria
PUFJ800101AB1
{CARD}
012345678901234567
persona@example.com
Término Que No Aparece
"""
KEEP = ["OXXO REFORMA", "12-ene-2026", "$9,010.00", "$1,234.56", "2 de 12", "15/01/2026"]


def make_statement(path, password=None):
    doc = pymupdf.open()
    page = doc.new_page()
    y = 40

    def put(text, x=40, **kw):
        nonlocal y
        page.insert_text((x, y), text, fontsize=9, **kw)
        y += 12

    put("DESGLOSE DE MOVIMIENTOS")
    put(NAME)
    put("PRUEBA FICTICIO JOSE ANGEL")  # reordered, no accents
    put("Calle Inventada 742, Colonia Imaginaria, C.P. 01234")
    put("RFC PUFJ800101AB1  CURP PUFJ800101HDFRCS09")
    put("Tarjeta 4000123456789010 terminacion 9010")
    put("Digital ************4321")
    put("CLABE 012 345 67890123456 7")
    put("persona@example.com  Tel 55 1234 5678")
    put("Folio fiscal 123e4567-e89b-12d3-a456-426614174000")
    put("aGVsbG8rd29ybGQvZm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA==")
    put("12-ene-2026  15/01/2026  OXXO REFORMA  $1,234.56")
    put("LAPTOP  $9,010.00  2 de 12  Ref 00987654321")
    put(f"oculto {NAME}", color=(1, 1, 1))  # white text
    put(f"invisible {CARD}", render_mode=3)
    page.insert_text((40, y), "JOSÉ ÁNGEL PRUEBA", fontsize=9)  # wrapped name
    page.insert_text((40, y + 11), "FICTICIO", fontsize=9)
    page.insert_text((40, 2000), f"fuera {NAME}", fontsize=9)  # off the page

    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 40, 40))
    pix.clear_with(90)
    page.insert_image((400, 40, 440, 80), pixmap=pix)
    for i in range(10):  # QR drawn as shapes
        page.draw_rect((400 + i * 4, 100, 402 + i * 4, 140), fill=(0, 0, 0))
    page.add_text_annot((300, 300), NAME)
    page.insert_link(
        {"kind": pymupdf.LINK_URI, "from": pymupdf.Rect(0, 0, 9, 9), "uri": "https://x.test/PUFJ800101AB1"}
    )
    doc.set_metadata({"author": NAME, "title": CARD})
    doc.set_xml_metadata(f"<x>{NAME}</x>")
    doc.embfile_add("cfdi.xml", NAME.encode(), filename="cfdi.xml")
    doc.set_toc([[1, NAME, 1]])
    kw = {}
    if password:
        kw = dict(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw=password, owner_pw=password)
    doc.save(path, **kw)
    doc.close()


@pytest.fixture
def private(tmp_path):
    scrub.cmd_init(tmp_path)
    (tmp_path / "terms.txt").write_text(TERMS, encoding="utf-8")
    return tmp_path


def test_scrubs_everything_and_keeps_transactions(private, capsys):
    make_statement(private / "raw" / "Jose Prueba.pdf")
    assert scrub.cmd_run(private) == 0
    text = (private / "out" / "sample-credit-1-remaining-text.txt").read_text(encoding="utf-8")
    for keep in KEEP:
        assert keep in text
    flat = scrub.norm(text)
    for gone in ("prueba", "ficticio", "angel", "inventada", "01234", "800101", "4321",
                 "56789", "example", "5512", "123e4567", "avgsbg8", "00987654321"):
        assert gone not in flat, gone

    doc = pymupdf.open(private / "out" / "sample-credit-1.pdf")
    assert not doc[0].get_images() and not doc.embfile_count() and not doc.get_toc()
    # The image and QR area is empty, and the name is one bar, not one per letter.
    bars = [d["rect"] for d in doc[0].get_drawings()]
    assert not any(r.intersects((395, 36, 445, 39)) or r.intersects((395, 100, 445, 140))
                   and r.x0 >= 395 for r in bars)
    assert len([r for r in bars if r.y0 < 52 < r.y1]) == 1
    printed = capsys.readouterr().out
    assert "[8] were never found" in printed
    for secret in ("Jose", "PRUEBA", "9010", "PUFJ"):
        assert secret not in printed


@pytest.mark.parametrize("text, hidden", [
    ("Calle: C LAS", " C LAS"),
    ("Código Postal de Domicilio Fiscal: 01234", " 01234"),
    ("QR \ufffd\ufffd\ue001", "\ufffd\ufffd\ue001"),
])
def test_bbva_specific_patterns(text, hidden):
    line = [(c, (0, 0, 1, 1)) for c in text]
    marked = set().union(*scrub.find_patterns([line]).values())
    assert "".join(text[ci] for _, ci in sorted(marked)) == hidden


def test_checker_rejects_unscrubbed_file(private):
    src = private / "raw" / "a.pdf"
    make_statement(src)
    problems = "\n".join(scrub.check(src, scrub.load_terms(private), "credit"))
    for expected in ("line 1 still", "RFC", "images", "annotations", "metadata is not",
                     "XMP", "attachments", "bookmarks", "raw PDF data", "second reader"):
        assert expected in problems, expected


def test_failed_check_leaves_no_output(private, monkeypatch):
    make_statement(private / "raw" / "a.pdf")
    monkeypatch.setattr(scrub, "check", lambda *a: ["leak"])
    assert scrub.cmd_run(private) == 1
    assert not list((private / "out").iterdir())


def test_password(private, monkeypatch):
    make_statement(private / "raw" / "a.pdf", password="fake-pw")
    monkeypatch.setattr(scrub.getpass, "getpass", lambda _: "fake-pw")
    assert scrub.cmd_run(private) == 0
    assert not pymupdf.open(private / "out" / "sample-credit-1.pdf").needs_pass


def test_scanned_page_is_refused(private):
    doc = pymupdf.open()
    doc.new_page()
    doc.save(private / "raw" / "a.pdf")
    with pytest.raises(scrub.ScrubError, match="no readable text"):
        scrub.cmd_run(private)
    assert not list((private / "out").iterdir())


def test_unfilled_terms_are_refused(tmp_path):
    scrub.cmd_init(tmp_path)
    with pytest.raises(scrub.ScrubError, match="fewer than 3"):
        scrub.cmd_run(tmp_path)


def test_approve_needs_explicit_yes(private, monkeypatch, tmp_path):
    monkeypatch.setattr(scrub, "SAMPLES", tmp_path / "samples")
    make_statement(private / "raw" / "a.pdf")
    scrub.cmd_run(private)
    monkeypatch.setattr("builtins.input", lambda _: "y")
    assert scrub.cmd_approve(private) == 1
    assert not (tmp_path / "samples").exists()
    monkeypatch.setattr("builtins.input", lambda _: "YES")
    assert scrub.cmd_approve(private) == 0
    assert (tmp_path / "samples" / "sample-credit-1.pdf").exists()


def make_debit(path, rows=True):
    doc = pymupdf.open()
    page = doc.new_page()
    def put(y, *cells):
        for x, text in cells:
            page.insert_text((x, y), text, fontsize=8)
    put(40, (40, NAME), (300, "No. de Cuenta 0123456789"))
    put(60, (40, "Detalle de Movimientos Realizados"))
    if rows:
        put(80, (40, "OPER"), (80, "LIQ"), (120, "DESCRIPCION"), (380, "CARGOS"), (440, "ABONOS"), (500, "SALDO"))
        put(100, (40, "03/MAR"), (80, "03/MAR"), (120, "SPEI ENVIADO BANORTE"), (380, "1,500.00"), (500, "8,500.00"))
        put(110, (120, "0030325 renta depa Maria Inventada"))
        put(120, (120, "00072180001112223334"))
        put(130, (120, "MARIA INVENTADA LUZ"))
        put(150, (40, "04/MAR"), (80, "04/MAR"), (120, "OXXO REFORMA"), (380, "85.50"))
        put(160, (120, "RFC: CCO8605231N4 AUT: 123456"))
        put(180, (40, "05/MAR"), (80, "06/MAR"), (120, "PAGO CUENTA DE TERCERO PEDRO"), (440, "2,000.00"))
        put(190, (120, "BNET 0123456789 tacos con Pedro"))
        put(210, (40, "06/MAR"), (80, "06/MAR"), (120, "PAGO TARJETA DE CREDITO"), (380, "3,000.00"))
        put(230, (40, "Total de Movimientos"))
        put(250, (40, "Le informamos que puede consultar"))
    doc.save(path)
    doc.close()


def test_debit_hides_other_people(private):
    make_debit(private / "raw" / "d.pdf")
    assert scrub.cmd_run(private) == 0
    text = (private / "out" / "sample-debit-1-remaining-text.txt").read_text(encoding="utf-8")
    for keep in ("03/MAR", "SPEI ENVIADO BANORTE", "1,500.00", "8,500.00", "OXXO REFORMA", "85.50", "2,000.00",
                 "PAGO CUENTA DE TERCERO", "PAGO TARJETA DE CREDITO", "Total de Movimientos", "Le informamos"):
        assert keep in text, keep
    for gone in ("maria", "inventada", "luz", "pedro", "tacos", "depa", "0072180", "0123456789", "123456", "0030325"):
        assert gone not in scrub.norm(text), gone


def test_checker_rejects_debit_with_names(private):
    make_debit(private / "raw" / "d.pdf")
    problems = scrub.check(private / "raw" / "d.pdf", [], "debit")
    assert any("transfer detail" in p for p in problems)


def test_unknown_layout_is_refused(private):
    make_debit(private / "raw" / "d.pdf", rows=False)
    with pytest.raises(scrub.ScrubError, match="not recognised"):
        scrub.cmd_run(private)
    assert not list((private / "out").iterdir())
