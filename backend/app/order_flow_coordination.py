import asyncio
import json
import logging
from typing import Any
from uuid import uuid4

from redis.asyncio import Redis


logger = logging.getLogger(__name__)
LEASE_KEY = "axen:order-flow:collector:leader"
SNAPSHOT_KEY_PREFIX = "axen:order-flow:snapshot:"
SNAPSHOT_CHANNEL = "axen:order-flow:snapshots"
RENEW_LEASE_SCRIPT = """
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0
"""
RELEASE_LEASE_SCRIPT = """
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
"""


class OrderFlowCoordination:
    def __init__(self, redis_url: str, lease_seconds: int) -> None:
        self.redis: Redis = Redis.from_url(redis_url, decode_responses=True)
        self.lease_seconds = lease_seconds
        self.lease_token = uuid4().hex
        self._pubsub = None

    async def connect(self) -> None:
        await self.redis.ping()
        self._pubsub = self.redis.pubsub()
        await self._pubsub.subscribe(SNAPSHOT_CHANNEL)

    async def try_acquire_lease(self) -> bool:
        return bool(await self.redis.set(
            LEASE_KEY,
            self.lease_token,
            nx=True,
            px=self.lease_seconds * 1_000,
        ))

    async def renew_lease(self) -> bool:
        renewed = await self.redis.eval(
            RENEW_LEASE_SCRIPT,
            1,
            LEASE_KEY,
            self.lease_token,
            self.lease_seconds * 1_000,
        )
        return bool(renewed)

    async def release_lease(self) -> None:
        await self.redis.eval(RELEASE_LEASE_SCRIPT, 1, LEASE_KEY, self.lease_token)

    @staticmethod
    def snapshot_key(market: str, symbol: str) -> str:
        return f"{SNAPSHOT_KEY_PREFIX}{market}:{symbol.upper()}"

    async def publish_snapshot(self, snapshot: dict[str, Any]) -> None:
        market = str(snapshot["market"])
        symbol = str(snapshot["symbol"]).upper()
        encoded = json.dumps(snapshot, separators=(",", ":"), allow_nan=False)
        await self.redis.set(self.snapshot_key(market, symbol), encoded)
        await self.redis.publish(SNAPSHOT_CHANNEL, encoded)

    async def load_snapshot(self, market: str, symbol: str) -> dict[str, Any] | None:
        encoded = await self.redis.get(self.snapshot_key(market, symbol))
        return json.loads(encoded) if encoded is not None else None

    async def listen_for_snapshots(self):
        if self._pubsub is None:
            raise RuntimeError("Order-flow Redis subscription is not connected")
        while True:
            message = await self._pubsub.get_message(
                ignore_subscribe_messages=True,
                timeout=1,
            )
            if message and message.get("data"):
                try:
                    yield json.loads(message["data"])
                except (TypeError, json.JSONDecodeError):
                    logger.warning("Ignoring malformed shared order-flow snapshot")
            else:
                await asyncio.sleep(0.05)

    async def close(self) -> None:
        if self._pubsub is not None:
            await self._pubsub.unsubscribe(SNAPSHOT_CHANNEL)
            await self._pubsub.aclose()
            self._pubsub = None
        await self.redis.aclose()
