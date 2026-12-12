"""Focused tests for /maps/geocode global search, Malaysia ranking bias, and error logging."""

from contextlib import contextmanager
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
import httpx
import pytest

import geocoding
import main


def _mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn

    return db


def _setup_owner_route(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(geocoding, "_database", _mock_db(conn))
    monkeypatch.setattr(geocoding, "_owner_organization", lambda _c, _u: None)
    main.app.dependency_overrides[geocoding._user] = lambda: {"id": "owner-user-1"}


@pytest.fixture(autouse=True)
def _clean_geocode_state():
    geocoding.reset_geocoding_state()
    yield
    geocoding.reset_geocoding_state()
    main.app.dependency_overrides.clear()


def test_geoapify_defaults_to_global_search_with_malaysia_bias(monkeypatch):
    _setup_owner_route(monkeypatch)
    monkeypatch.delenv("GEOCODING_PROVIDER", raising=False)
    monkeypatch.delenv("LOCATIONIQ_API_KEY", raising=False)
    monkeypatch.setenv("GEOAPIFY_API_KEY", "test_geoapify_key")

    captured: dict = {}

    def fake_get(url, **kwargs):
        captured["url"] = url
        captured["params"] = dict(kwargs.get("params") or {})
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "features": [
                {
                    "geometry": {"coordinates": [24.9384, 60.1699]},
                    "properties": {
                        "formatted": "Helsinki, Uusimaa, Finland",
                        "address_line1": "Helsinki",
                        "city": "Helsinki",
                        "state": "Uusimaa",
                        "postcode": "00100",
                    },
                }
            ]
        }
        return resp

    monkeypatch.setattr(geocoding, "_http_get", fake_get)

    client = TestClient(main.app)
    res = client.get("/maps/geocode", params={"q": "Helsinki, Finland", "limit": 5})
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "geoapify"
    assert len(body["results"]) == 1
    assert body["results"][0]["display_name"] == "Helsinki, Uusimaa, Finland"
    assert captured["params"]["bias"] == "countrycode:my"
    assert "filter" not in captured["params"]


def test_photon_defaults_to_global_with_malaysia_bias_and_allows_explicit_filter(monkeypatch):
    _setup_owner_route(monkeypatch)
    monkeypatch.delenv("GEOCODING_PROVIDER", raising=False)
    monkeypatch.delenv("LOCATIONIQ_API_KEY", raising=False)
    monkeypatch.delenv("GEOAPIFY_API_KEY", raising=False)

    calls: list[dict] = []

    def fake_get(url, **kwargs):
        calls.append(dict(kwargs.get("params") or {}))
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "features": [
                {
                    "geometry": {"coordinates": [24.9384, 60.1699]},
                    "properties": {
                        "countrycode": "FI",
                        "name": "Helsinki",
                        "city": "Helsinki",
                        "country": "Finland",
                    },
                },
                {
                    "geometry": {"coordinates": [101.6869, 3.139]},
                    "properties": {
                        "countrycode": "MY",
                        "name": "Kuala Lumpur",
                        "city": "Kuala Lumpur",
                        "country": "Malaysia",
                    },
                },
            ]
        }
        return resp

    monkeypatch.setattr(geocoding, "_http_get", fake_get)

    client = TestClient(main.app)
    global_res = client.get("/maps/geocode", params={"q": "Helsinki", "limit": 5})
    assert global_res.status_code == 200
    global_body = global_res.json()
    assert global_body["provider"] == "photon"
    assert [item["display_name"] for item in global_body["results"]] == [
        "Helsinki, Finland",
        "Kuala Lumpur, Malaysia",
    ]
    assert calls[0]["lat"] == 4.2105
    assert calls[0]["lon"] == 101.9758

    geocoding.reset_geocoding_state()
    my_only_res = client.get("/maps/geocode", params={"q": "Helsinki", "country_code": "my", "limit": 5})
    assert my_only_res.status_code == 200
    assert [item["display_name"] for item in my_only_res.json()["results"]] == [
        "Kuala Lumpur, Malaysia"
    ]


def test_geoapify_explicit_country_code_uses_hard_filter(monkeypatch):
    _setup_owner_route(monkeypatch)
    monkeypatch.delenv("GEOCODING_PROVIDER", raising=False)
    monkeypatch.delenv("LOCATIONIQ_API_KEY", raising=False)
    monkeypatch.setenv("GEOAPIFY_API_KEY", "test_geoapify_key")

    captured: dict = {}

    def fake_get(_url, **kwargs):
        captured["params"] = dict(kwargs.get("params") or {})
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {"features": []}
        return resp

    monkeypatch.setattr(geocoding, "_http_get", fake_get)

    client = TestClient(main.app)
    res = client.get("/maps/geocode", params={"q": "Shah Alam", "country_code": "my"})
    assert res.status_code == 200
    assert captured["params"]["filter"] == "countrycode:my"
    assert "bias" not in captured["params"]


def test_upstream_errors_expose_status_without_leaking_api_key(monkeypatch):
    _setup_owner_route(monkeypatch)
    monkeypatch.delenv("GEOCODING_PROVIDER", raising=False)
    monkeypatch.delenv("LOCATIONIQ_API_KEY", raising=False)
    monkeypatch.setenv("GEOAPIFY_API_KEY", "super_secret_geoapify_key")

    def fake_unauthorized(_url, **_kwargs):
        resp = MagicMock()
        resp.status_code = 401
        resp.reason_phrase = "Unauthorized"
        resp.json.return_value = {"message": "Invalid apiKey"}
        return resp

    monkeypatch.setattr(geocoding, "_http_get", fake_unauthorized)

    client = TestClient(main.app)
    res_401 = client.get("/maps/geocode", params={"q": "Helsinki, Finland"})
    assert res_401.status_code == 503
    detail_401 = res_401.json()["detail"]
    assert "geoapify HTTP 401: Invalid apiKey" in detail_401
    assert "super_secret_geoapify_key" not in detail_401

    geocoding.reset_geocoding_state()

    def fake_timeout(_url, **_kwargs):
        raise httpx.ReadTimeout(
            "timed out for url 'https://api.geoapify.com/v1/geocode/autocomplete?apiKey=super_secret_geoapify_key'"
        )

    monkeypatch.setattr(geocoding, "_http_get", fake_timeout)
    res_timeout = client.get("/maps/geocode", params={"q": "Helsinki, Finland"})
    assert res_timeout.status_code == 503
    detail_timeout = res_timeout.json()["detail"]
    assert "geoapify: ReadTimeout" in detail_timeout
    assert "super_secret_geoapify_key" not in detail_timeout
