"""Plain data structures shared by extractors, storage and the UI."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date


@dataclass
class LineItem:
    raw_name: str
    quantity: float
    unit_price: float
    total: float
    discount: float = 0.0  # positive number, amount taken off `total`
    ptu: str | None = None  # VAT letter (A, B, C, ...)
    weighed: bool = False  # quantity printed as a weight, e.g. "2,000"

    @property
    def paid(self) -> float:
        return round(self.total - self.discount, 2)

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class Receipt:
    store: str | None = None
    purchase_date: date | None = None
    total: float | None = None
    items: list[LineItem] = field(default_factory=list)
    raw_text: str = ""
    extractor: str = "manual"
    warnings: list[str] = field(default_factory=list)

    @property
    def items_sum(self) -> float:
        return round(sum(i.paid for i in self.items), 2)

    def total_matches(self, tol: float = 0.011) -> bool | None:
        if self.total is None:
            return None
        return abs(self.items_sum - self.total) <= tol
