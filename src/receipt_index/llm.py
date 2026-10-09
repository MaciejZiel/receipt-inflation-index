"""Optional Claude vision extractor: receipt image -> structured JSON -> Receipt.

Used only when ANTHROPIC_API_KEY is set. The model id is configurable via
RII_ANTHROPIC_MODEL (default ``claude-opus-5-5``) and effort via RII_ANTHROPIC_EFFORT.
Structured outputs (``output_config.format`` with a JSON schema) guarantee the
response text is schema-valid JSON.
"""

from __future__ import annotations

import base64
import io
import json
from datetime import date

from PIL import Image

from .config import ANTHROPIC_EFFORT, ANTHROPIC_MODEL, anthropic_api_key_present
from .extractors import ExtractorUnavailable
from .models import LineItem, Receipt

RECEIPT_SCHEMA = {
    "type": "object",
    "properties": {
        "store": {"type": ["string", "null"]},
        "purchase_date": {"type": ["string", "null"], "description": "YYYY-MM-DD"},
        "total": {"type": ["number", "null"]},
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "raw_name": {"type": "string"},
                    "quantity": {"type": "number"},
                    "unit_price": {"type": "number"},
                    "total": {"type": "number"},
                    "discount": {"type": "number"},
                    "ptu": {"type": ["string", "null"]},
                },
                "required": ["raw_name", "quantity", "unit_price", "total", "discount", "ptu"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["store", "purchase_date", "total", "items"],
    "additionalProperties": False,
}

PROMPT = """This is a photo of a Polish shopping receipt (paragon fiskalny).
Extract every purchased line item exactly as printed.
- raw_name: product name as printed (keep abbreviations, sizes such as 1L or 500G)
- quantity: count, or weight in kg for weighed goods (e.g. 0,734 -> 0.734)
- unit_price and total: in PLN as numbers (comma decimals -> dot)
- discount: positive PLN amount from a following "Rabat"/"Upust" line applied to this item, else 0
- ptu: the VAT letter printed after the line total (A, B, C...), or null
Also return the store chain name, the purchase date (YYYY-MM-DD) and the receipt total
("SUMA PLN"). Use null for anything not legible. Do not invent items."""


def _media_type(image_bytes: bytes) -> tuple[bytes, str]:
    img = Image.open(io.BytesIO(image_bytes))
    fmt = (img.format or "").upper()
    if fmt in {"PNG", "JPEG", "GIF", "WEBP"}:
        return image_bytes, f"image/{fmt.lower()}"
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="PNG")
    return buf.getvalue(), "image/png"


def receipt_from_json(data: dict, raw_text: str = "") -> Receipt:
    d = None
    if data.get("purchase_date"):
        try:
            d = date.fromisoformat(data["purchase_date"])
        except ValueError:
            d = None
    items = [
        LineItem(raw_name=i["raw_name"], quantity=float(i["quantity"]),
                 unit_price=float(i["unit_price"]), total=float(i["total"]),
                 discount=abs(float(i.get("discount") or 0.0)), ptu=i.get("ptu"))
        for i in data.get("items", [])
    ]
    r = Receipt(store=data.get("store"), purchase_date=d, total=data.get("total"),
                items=items, raw_text=raw_text, extractor=f"claude:{ANTHROPIC_MODEL}")
    if r.total is not None and r.total_matches() is False:
        r.warnings.append(f"Sum of items {r.items_sum:.2f} differs from receipt total {r.total:.2f}")
    return r


class ClaudeVisionExtractor:
    name = "claude"

    def __init__(self, client=None, model: str = ANTHROPIC_MODEL, effort: str = ANTHROPIC_EFFORT):
        self.model = model
        self.effort = effort
        self._client = client

    @property
    def client(self):
        if self._client is None:
            if not anthropic_api_key_present():
                raise ExtractorUnavailable("ANTHROPIC_API_KEY is not set – Claude extractor disabled")
            import anthropic

            self._client = anthropic.Anthropic()
        return self._client

    def extract(self, image_bytes: bytes) -> Receipt:
        import anthropic

        data, media_type = _media_type(image_bytes)
        try:
            response = self.client.beta.messages.create(
                model=self.model,
                max_tokens=16000,
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",  # re-run server-side on a recommended model if declined
                output_config={
                    "effort": self.effort,
                    "format": {"type": "json_schema", "schema": RECEIPT_SCHEMA},
                },
                messages=[{
                    "role": "user",
                    "content": [
                        {"type": "image", "source": {"type": "base64", "media_type": media_type,
                                                     "data": base64.standard_b64encode(data).decode()}},
                        {"type": "text", "text": PROMPT},
                    ],
                }],
            )
        except anthropic.AuthenticationError as e:
            raise ExtractorUnavailable(f"Anthropic authentication failed: {e.message}") from e
        except anthropic.RateLimitError as e:
            raise ExtractorUnavailable("Anthropic rate limit hit – try again later") from e
        except anthropic.APIStatusError as e:
            raise ExtractorUnavailable(f"Anthropic API error {e.status_code}: {e.message}") from e
        except anthropic.APIConnectionError as e:
            raise ExtractorUnavailable("Cannot reach the Anthropic API") from e

        if response.stop_reason == "refusal":
            raise ExtractorUnavailable("Claude declined to process this image")
        if response.stop_reason == "max_tokens":
            raise ExtractorUnavailable("Claude response was truncated (max_tokens)")
        text = next((b.text for b in response.content if b.type == "text"), None)
        if not text:
            raise ExtractorUnavailable("Claude returned no text content")
        return receipt_from_json(json.loads(text), raw_text=text)
