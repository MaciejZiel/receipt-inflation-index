import io
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from PIL import Image

from receipt_index import extractors
from receipt_index.extractors import ExtractorUnavailable, available_extractors
from receipt_index.llm import RECEIPT_SCHEMA, ClaudeVisionExtractor


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 60), "white").save(buf, format="PNG")
    return buf.getvalue()


PAYLOAD = {
    "store": "Lidl", "purchase_date": "2026-05-22", "total": 9.47,
    "items": [
        {"raw_name": "Mleko 1l", "quantity": 2, "unit_price": 3.49, "total": 6.98, "discount": 1.0, "ptu": "C"},
        {"raw_name": "Banany luz", "quantity": 0.5, "unit_price": 6.98, "total": 3.49, "discount": 0, "ptu": "C"},
    ],
}


def _client(text: str | None, stop_reason: str = "end_turn"):
    content = [SimpleNamespace(type="thinking", thinking="")]
    if text is not None:
        content.append(SimpleNamespace(type="text", text=text))
    client = MagicMock()
    client.beta.messages.create.return_value = SimpleNamespace(content=content, stop_reason=stop_reason)
    return client


def test_extracts_structured_receipt_with_mocked_client():
    client = _client(json.dumps(PAYLOAD))
    r = ClaudeVisionExtractor(client=client, model="claude-test-model", effort="low").extract(_png())
    assert r.store == "Lidl" and str(r.purchase_date) == "2026-05-22"
    assert [i.raw_name for i in r.items] == ["Mleko 1l", "Banany luz"]
    assert r.items[0].paid == 5.98 and r.total_matches()
    assert r.extractor.startswith("claude:")

    kwargs = client.beta.messages.create.call_args.kwargs
    assert kwargs["model"] == "claude-test-model"
    assert kwargs["output_config"]["format"] == {"type": "json_schema", "schema": RECEIPT_SCHEMA}
    assert kwargs["output_config"]["effort"] == "low"
    image_block = kwargs["messages"][0]["content"][0]
    assert image_block["type"] == "image" and image_block["source"]["media_type"] == "image/png"
    assert "temperature" not in kwargs and "thinking" not in kwargs


def test_refusal_is_reported_not_parsed():
    with pytest.raises(ExtractorUnavailable, match="declined"):
        ClaudeVisionExtractor(client=_client(None, "refusal")).extract(_png())


def test_truncation_is_reported():
    with pytest.raises(ExtractorUnavailable, match="truncated"):
        ClaudeVisionExtractor(client=_client("{", "max_tokens")).extract(_png())


def test_missing_api_key_degrades_gracefully(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert "claude" not in available_extractors()
    with pytest.raises(ExtractorUnavailable, match="ANTHROPIC_API_KEY"):
        ClaudeVisionExtractor().extract(_png())


def test_claude_listed_when_key_present(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    assert "claude" in available_extractors()
    assert isinstance(extractors.get_extractor("claude"), ClaudeVisionExtractor)


def test_model_is_configurable_via_env(monkeypatch):
    import importlib

    from receipt_index import config, llm

    monkeypatch.setenv("RII_ANTHROPIC_MODEL", "claude-some-other-model")
    importlib.reload(config)
    importlib.reload(llm)
    try:
        assert llm.ClaudeVisionExtractor().model == "claude-some-other-model"
    finally:
        monkeypatch.delenv("RII_ANTHROPIC_MODEL")
        importlib.reload(config)
        importlib.reload(llm)
