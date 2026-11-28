import json

import pytest

from app.order_flow_coordination import (
    LEASE_KEY,
    OrderFlowCoordination,
    RELEASE_LEASE_SCRIPT,
    RENEW_LEASE_SCRIPT,
)


class FakePubSub:
    async def subscribe(self, channel):
        self.channel = channel

    async def unsubscribe(self, channel):
        return None

    async def aclose(self):
        return None


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.pubsub_client = FakePubSub()
        self.messages = []

    async def ping(self):
        return True

    async def set(self, key, value, nx=False, px=None):
        if nx and key in self.values:
            return None
        self.values[key] = value
        return "OK"

    async def eval(self, script, key_count, key, token, *args):
        if self.values.get(key) != token:
            return 0
        if script == RENEW_LEASE_SCRIPT:
            return 1
        if script == RELEASE_LEASE_SCRIPT:
            self.values.pop(key, None)
            return 1
        raise AssertionError("Unexpected Redis script")

    def pubsub(self):
        return self.pubsub_client

    async def publish(self, channel, value):
        self.messages.append((channel, value))
        return 1

    async def get(self, key):
        return self.values.get(key)

    async def aclose(self):
        return None


@pytest.mark.asyncio
async def test_collector_lease_is_exclusive_and_token_checked() -> None:
    redis = FakeRedis()
    leader = OrderFlowCoordination("redis://unused", 30)
    follower = OrderFlowCoordination("redis://unused", 30)
    leader.redis = redis
    follower.redis = redis

    assert await leader.try_acquire_lease() is True
    assert await follower.try_acquire_lease() is False
    assert await follower.renew_lease() is False
    assert await leader.renew_lease() is True
    await leader.release_lease()
    assert LEASE_KEY not in redis.values
    assert await follower.try_acquire_lease() is True


@pytest.mark.asyncio
async def test_shared_snapshot_is_stored_and_published_as_json() -> None:
    redis = FakeRedis()
    coordinator = OrderFlowCoordination("redis://unused", 30)
    coordinator.redis = redis
    await coordinator.connect()
    snapshot = {
        "market": "spot",
        "symbol": "BTCUSDT",
        "book": {"synced": True},
        "analytics": {"cvd": "1"},
        "liquidity": {"history": []},
    }

    await coordinator.publish_snapshot(snapshot)

    assert await coordinator.load_snapshot("spot", "BTCUSDT") == snapshot
    assert json.loads(redis.messages[0][1]) == snapshot
    await coordinator.close()
