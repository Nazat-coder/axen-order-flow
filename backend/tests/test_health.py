from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_health_returns_verified_status() -> None:
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["live_trading_enabled"] is False
    assert payload["timestamp_utc"].endswith("+00:00")


def test_capabilities_do_not_advertise_enabled_trading() -> None:
    response = client.get("/api/v1/capabilities")

    assert response.status_code == 200
    payload = response.json()
    assert payload["spot_trading"] == "disabled"
    assert payload["futures_trading"] == "disabled"


def test_frontend_routes_serve_spa_and_assets(monkeypatch, tmp_path) -> None:
    import app.main as main

    assets = tmp_path / "assets"
    assets.mkdir()
    (tmp_path / "index.html").write_text("<main>preview</main>", encoding="utf-8")
    (assets / "app.js").write_text("window.preview = true;", encoding="utf-8")
    monkeypatch.setattr(main, "frontend_dist", tmp_path)

    page = client.get("/app")
    asset = client.get("/assets/app.js")
    missing_api = client.get("/api/v1/not-found")

    assert page.status_code == 200
    assert page.text == "<main>preview</main>"
    assert asset.status_code == 200
    assert asset.text == "window.preview = true;"
    assert missing_api.status_code == 404


def test_ready_endpoint_reports_database() -> None:
    with TestClient(app) as test_client:
        response = test_client.get("/api/v1/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


def test_order_flow_archive_status_exposes_retention_and_health() -> None:
    with TestClient(app) as test_client:
        response = test_client.get("/api/v1/order-flow/archive/status")

    assert response.status_code == 200
    assert response.json()["state"] == "running"
    assert response.json()["retention_days"] == 7


def test_archive_query_route_enforces_window_and_returns_bounded_page(monkeypatch) -> None:
    async def fake_query_events(**kwargs):
        return {
            "events": [],
            "has_more": False,
            "replay_ready": False,
            "received_window": [kwargs["start"].isoformat(), kwargs["end"].isoformat()],
        }

    from app.routers.order_flow import service as order_flow_service

    monkeypatch.setattr(order_flow_service.archive, "query_events", fake_query_events)
    with TestClient(app) as test_client:
        response = test_client.get(
            "/api/v1/order-flow/archive/spot/BTCUSDT",
            params={"from_ms": 1_000, "to_ms": 2_000, "limit": 1},
        )
        too_wide = test_client.get(
            "/api/v1/order-flow/archive/spot/BTCUSDT",
            params={"from_ms": 0, "to_ms": 8 * 86_400_000},
        )

    assert response.status_code == 200
    assert response.json()["replay_ready"] is False
    assert response.json()["received_window"][0].startswith("1970-01-01T00:00:01")
    assert too_wide.status_code == 422


def test_archive_coverage_route_enforces_bounded_window(monkeypatch) -> None:
    async def fake_coverage_manifest(**kwargs):
        return {
            "manifest_version": 1,
            "depth_replay_ready": False,
            "passed_max_events": kwargs["max_events"],
        }

    from app.routers.order_flow import service as order_flow_service

    monkeypatch.setattr(
        order_flow_service.archive,
        "coverage_manifest",
        fake_coverage_manifest,
    )
    with TestClient(app) as test_client:
        response = test_client.get(
            "/api/v1/order-flow/archive/coverage/spot/BTCUSDT",
            params={
                "from_ms": 1_000,
                "to_ms": 2_000,
                "max_events": 200,
            },
        )
        too_wide = test_client.get(
            "/api/v1/order-flow/archive/coverage/spot/BTCUSDT",
            params={"from_ms": 0, "to_ms": 8 * 86_400_000},
        )
        over_limit = test_client.get(
            "/api/v1/order-flow/archive/coverage/spot/BTCUSDT",
            params={
                "from_ms": 1_000,
                "to_ms": 2_000,
                "max_events": 50_001,
            },
        )

    assert response.status_code == 200
    assert response.json()["passed_max_events"] == 200
    assert too_wide.status_code == 422
    assert over_limit.status_code == 422
