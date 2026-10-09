import pytest

from receipt_index.evaluation import normalization_accuracy
from receipt_index.normalize import clean_name, default_catalog
from receipt_index.units import Size, base_quantity, parse_size


@pytest.mark.parametrize("raw, pid", [
    ("MLEKO UHT 3,2% 1L", "mleko_1l"),
    ("Łaciate 1L", "mleko_1l"),
    ("JOG.NATURALNY 400G", "jogurt_naturalny"),
    ("Jog. natur. 400g", "jogurt_naturalny"),
    ("SER GOUDA PLASTRY 150G", "ser_zolty"),
    ("POMIDORY MALINOWE LUZ", "pomidory"),
    ("SOK JABŁKOWY 1L", "sok"),  # must not map to apples
    ("Filet z piersi kurczaka", "kurczak_filet"),
    ("MLEK0 UHT 1L", "mleko_1l"),  # OCR zero -> fuzzy
    ("CZEKOLDA MLECZNA 100G", "czekolada"),  # typo -> fuzzy
    ("ŻYWIEC ZDRÓJ 1,5L", "woda"),
])
def test_matches(raw, pid):
    m = default_catalog().match(raw)
    assert m.product is not None and m.product.id == pid, (raw, m)


@pytest.mark.parametrize("raw", ["TORBA FOLIOWA", "BATERIE AA 4SZT", "PŁYN DO NACZYŃ 1L"])
def test_unknown_products_stay_unmatched(raw):
    assert default_catalog().match(raw).product is None


def test_all_synthetic_store_names_map_correctly():
    acc, errors = normalization_accuracy()
    assert acc == 100.0, errors


def test_clean_name():
    assert clean_name("MLEKO UHT 3,2% 1L") == "mleko uht"
    assert clean_name("JABŁKA LUZ") == "jablka"


@pytest.mark.parametrize("name, size", [
    ("MLEKO 1L", Size(1.0, "l")), ("WODA 1,5L", Size(1.5, "l")), ("SER 150G", Size(0.15, "kg")),
    ("JAJA 10SZT", Size(10, "szt")), ("SOK 200ML", Size(0.2, "l")), ("PIWO 6x0,5L", Size(3.0, "l")),
    ("MLEKO UHT 3,2% 1L", Size(1.0, "l")), ("BANANY LUZ", None),
])
def test_parse_size(name, size):
    assert parse_size(name) == size


def test_base_quantity():
    assert base_quantity(0.734, None, "kg", None) == (0.734, "kg")  # weighed
    assert base_quantity(2, Size(0.5, "kg"), "kg", 0.5) == (1.0, "kg")  # 2 x 500g
    assert base_quantity(3, Size(0.05, "kg"), "szt", 1) == (3, "szt")  # rolls priced per piece
    assert base_quantity(1, None, "l", 1.0) == (1.0, "l")  # catalog default size
    assert base_quantity(1, None, "kg", None) is None  # unknown amount
