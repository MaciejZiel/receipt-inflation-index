import random
from datetime import date

import pytest

from receipt_index.parser import detect_store, parse_date, parse_item_line, parse_receipt_text
from receipt_index.synthetic import make_receipt, render_text


@pytest.mark.parametrize("line, expected", [
    ("MLEKO UHT 3,2% 1L        2 x3,49   6,98C", ("MLEKO UHT 3,2% 1L", 2, 3.49, 6.98, "C")),
    ("POMIDORY LUZ         0,734 x12,99  9,53C", ("POMIDORY LUZ", 0.734, 12.99, 9.53, "C")),
    ("Chleb zytni 500g       1 * 4,99    4,99 C", ("Chleb zytni 500g", 1, 4.99, 4.99, "C")),
    ("Masło Extra 200G 3 X7.49 22.47A", ("Masło Extra 200G", 3, 7.49, 22.47, "A")),
    ("WODA 1,5L   6 ×2,19  13,14B", ("WODA 1,5L", 6, 2.19, 13.14, "B")),
    # OCR noise: 'l' for 1, stray quote, letter O inside the price, punctuation between fields
    ("TWAROG 250G                  l x6,09 6,09C", ("TWAROG 250G", 1, 6.09, 6.09, "C")),
    ('BANANY                  "0,901 x8,79 7,92C', ("BANANY", 0.901, 8.79, 7.92, "C")),
    ("KAWA MIELONA 250G   1 x19,9O 19,9OC", ("KAWA MIELONA 250G", 1, 19.90, 19.90, "C")),
    ("Jablka Gala luz          0,848: x4,49.3,81C", ("Jablka Gala luz", 0.848, 4.49, 3.81, "C")),
    ("JOGURT NATURALNY 400G        2 x3,79: 7.,58C:", ("JOGURT NATURALNY 400G", 2, 3.79, 7.58, "C")),
    # multiplication sign lost entirely
    ("SER GOUDA 150G   2 5,99 11,98C", ("SER GOUDA 150G", 2, 5.99, 11.98, "C")),
])
def test_item_lines(line, expected):
    item = parse_item_line(line)
    assert item is not None
    assert (item.raw_name, item.quantity, item.unit_price, item.total, item.ptu) == pytest.approx(expected)


@pytest.mark.parametrize("line", [
    "SPRZEDAZ OPODATKOWANA C   45,67", "PTU C 5,00%   2,17", "2026-03-14   nr wydr. 0001", "", "-----",
])
def test_non_item_lines(line):
    assert parse_item_line(line) is None


def test_repairs_inconsistent_quantity():
    # OCR misread the quantity; qty * unit price must equal the line total
    item = parse_item_line("JAJA L 10SZT   7 x10,99 21,98C")
    assert item.quantity == 2 and item.total == 21.98


def test_full_receipt_with_discount_and_footer():
    text = """BIEDRONKA
ul. Przykładowa 1
2026-03-14                nr wydr. 0001
PARAGON FISKALNY
MLEKO UHT 3,2% 1L        2 x3,49   6,98C
Rabat                             -1,00C
POMIDORY LUZ         0,734 x12,99  9,53C
SPRZEDAZ OPODATKOWANA C           15,51
PTU C 5,00%                        0,74
SUMA PTU                           0,74
SUMA PLN                          15,51
"""
    r = parse_receipt_text(text)
    assert r.store == "Biedronka"
    assert r.purchase_date == date(2026, 3, 14)
    assert r.total == 15.51
    assert [i.raw_name for i in r.items] == ["MLEKO UHT 3,2% 1L", "POMIDORY LUZ"]
    assert r.items[0].discount == 1.0 and r.items[0].paid == 5.98
    assert r.total_matches() and not r.warnings


def test_total_mismatch_is_flagged():
    r = parse_receipt_text("PARAGON FISKALNY\nCHLEB 500G  1 x4,99 4,99C\nSUMA PLN 9,99\n")
    assert r.total_matches() is False
    assert any("differs" in w for w in r.warnings)


def test_dates_and_stores():
    assert parse_date("14.03.2026 12:01") == date(2026, 3, 14)
    assert parse_date("2026-03-14") == date(2026, 3, 14)
    assert parse_date("no date") is None
    assert detect_store("ŻABKA POLSKA\n...") == "Żabka"
    assert detect_store("LIDL sp. z o.o.") == "Lidl"
    assert detect_store("Sklep u Zdzicha") is None


def test_roundtrip_on_rendered_synthetic_receipts():
    """Rendered receipt text (no OCR) must parse back exactly."""
    rng = random.Random(3)
    for k in range(40):
        truth, _ = make_receipt(rng, date(2026, 1, 1 + k % 28), date(2025, 9, 1))
        parsed = parse_receipt_text(render_text(truth, k))
        assert parsed.store == truth.store
        assert parsed.purchase_date == truth.purchase_date
        assert parsed.total == pytest.approx(truth.items_sum)
        assert len(parsed.items) == len(truth.items)
        for p, t in zip(parsed.items, truth.items):
            assert (p.quantity, p.unit_price, p.total, p.discount) == pytest.approx(
                (t.quantity, t.unit_price, t.total, t.discount))
            assert p.raw_name == t.raw_name[: len(p.raw_name)]


def test_weight_printed_as_whole_kilograms_is_flagged():
    assert parse_item_line("JABLKA LUZ 2,000 x4,99 9,98C").weighed
    assert not parse_item_line("MLEKO UHT 3,2% 1L 2 x3,49 6,98C").weighed
    assert parse_item_line("SCHAB 2,000 kg x21,99 43,98C").weighed


def test_piece_count_printed_with_decimals_is_not_a_weight():
    # some tills print every count as '1,000'; without 'kg' or 'LUZ' this stays a piece count
    assert not parse_item_line("FILET Z KURCZAKA 1,000 x18,99 18,99C").weighed


def test_total_with_thousands_separator():
    text = "LIDL\n2026-03-04\nPARAGON FISKALNY\nKAWA 1KG 1 x89,00 89,00A\nSUMA PLN 1 089,00\n"
    assert parse_receipt_text(text).total == pytest.approx(1089.0)
