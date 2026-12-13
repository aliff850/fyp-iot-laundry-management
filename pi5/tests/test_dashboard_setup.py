"""Access-control checks for the Pi's local pairing handler."""

import base64

from werkzeug.security import generate_password_hash

from pi5.dashboard import dashboard


def _configured(monkeypatch):
    monkeypatch.setattr(dashboard, "INSTALLER_CODE_HASH", generate_password_hash("LOCAL-CODE-99"))
    monkeypatch.setattr(dashboard, "SETUP_USERNAME", "installer")
    monkeypatch.setattr(dashboard, "SETUP_CSRF_SECRET", "local-test-csrf-secret")
    monkeypatch.setattr(dashboard, "CLOUD_API_BASE", "https://api.example.test")


def _auth():
    return {"Authorization": "Bearer LOCAL-CODE-99"}


def test_dashboard_renders_repository_pairing_template():
    response = dashboard.app.test_client().get("/")
    assert response.status_code in (200, 302, 503)


def test_setup_requires_local_login(monkeypatch):
    _configured(monkeypatch)
    client = dashboard.app.test_client()
    response = client.get("/api/setup/gateway")
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"].startswith("Basic")
    assert client.post("/api/setup/pair", json={"code": "ABCDEFGHIJKL"}).status_code == 401


def test_pairing_requires_same_origin_csrf(monkeypatch):
    _configured(monkeypatch)
    client = dashboard.app.test_client()
    headers = _auth()
    assert client.post("/api/setup/pair", json={"code": "ABCDEFGHIJKL"}, headers=headers).status_code == 403
    headers.update({"Origin": "https://other.example", "X-Setup-CSRF": dashboard._csrf_token()})
    assert client.post("/api/setup/pair", json={"code": "ABCDEFGHIJKL"}, headers=headers).status_code == 403
    headers["Origin"] = "http://localhost"
    assert client.post("/api/setup/pair", json={"code": "bad"}, headers=headers).status_code == 400


def test_unconfigured_setup_fails_closed(monkeypatch):
    monkeypatch.setattr(dashboard, "INSTALLER_CODE_HASH", "")
    assert dashboard.app.test_client().get("/api/setup/gateway").status_code == 503


def test_trusted_local_proxy_fix_accepts_tailscale_https_and_blocks_spoofing(monkeypatch):
    _configured(monkeypatch)
    wrapped = dashboard._TrustedLocalProxyFix(dashboard.app.wsgi_app)
    monkeypatch.setattr(dashboard.app, "wsgi_app", wrapped)
    client = dashboard.app.test_client()

    headers = _auth()
    headers.update({
        "Origin": "https://pi5laundry.tailnet.ts.net",
        "X-Setup-CSRF": dashboard._csrf_token(),
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "pi5laundry.tailnet.ts.net",
    })

    # Co-located proxy peer (e.g., tailscaled via 10.42.0.1 or 127.0.0.1) passes HTTPS Origin CSRF
    res_trusted = client.post(
        "/api/setup/pair",
        json={"code": "bad"},
        headers=headers,
        environ_base={"REMOTE_ADDR": "10.42.0.1"},
    )
    assert res_trusted.status_code == 400

    # Untrusted AP/LAN client cannot spoof X-Forwarded-Proto / X-Forwarded-Host
    res_spoofed = client.post(
        "/api/setup/pair",
        json={"code": "bad"},
        headers=headers,
        environ_base={"REMOTE_ADDR": "10.42.0.57"},
    )
    assert res_spoofed.status_code == 403

    # Direct HTTP on AP without forwarded headers keeps working
    res_direct = client.post(
        "/api/setup/pair",
        json={"code": "bad"},
        headers={**_auth(), "Origin": "http://10.42.0.1:5000", "X-Setup-CSRF": dashboard._csrf_token()},
        base_url="http://10.42.0.1:5000",
        environ_base={"REMOTE_ADDR": "10.42.0.57"},
    )
    assert res_direct.status_code == 400


def test_waitress_trusted_proxy_kwargs_preserve_https_origin_for_tailscale(monkeypatch):
    from waitress.proxy_headers import proxy_headers_middleware

    _configured(monkeypatch)
    monkeypatch.setenv("SPINSENSE_DASHBOARD_BIND", "10.42.0.1")
    monkeypatch.setenv("SPINSENSE_TRUST_LOCAL_PROXY", "1")
    kwargs = dashboard._waitress_serve_kwargs()
    assert kwargs["trusted_proxy"] == "10.42.0.1"
    assert kwargs["clear_untrusted_proxy_headers"] is True
    assert {"x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"}.issubset(
        kwargs["trusted_proxy_headers"]
    )

    wrapped = proxy_headers_middleware(
        dashboard.app.wsgi_app,
        trusted_proxy=kwargs["trusted_proxy"],
        trusted_proxy_count=kwargs["trusted_proxy_count"],
        trusted_proxy_headers=kwargs["trusted_proxy_headers"],
        clear_untrusted=kwargs["clear_untrusted_proxy_headers"],
    )
    monkeypatch.setattr(dashboard.app, "wsgi_app", wrapped)
    client = dashboard.app.test_client()
    headers = {
        **_auth(),
        "Origin": "https://pi5laundry.tail70f968.ts.net",
        "X-Setup-CSRF": dashboard._csrf_token(),
        "X-Forwarded-For": "100.101.82.10",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "pi5laundry.tail70f968.ts.net",
    }
    res_tailscale = client.post(
        "/api/setup/pair",
        json={"code": "bad"},
        headers=headers,
        environ_base={"REMOTE_ADDR": "10.42.0.1"},
    )
    assert res_tailscale.status_code == 400

    res_spoofed = client.post(
        "/api/setup/pair",
        json={"code": "bad"},
        headers=headers,
        environ_base={"REMOTE_ADDR": "10.42.0.57"},
    )
    assert res_spoofed.status_code == 403
