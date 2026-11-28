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


def test_ready_endpoint_reports_database() -> None:
    with TestClient(app) as test_client:
        response = test_client.get("/api/v1/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"
