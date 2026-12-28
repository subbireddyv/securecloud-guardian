import secrets
import time
from collections.abc import Callable


class StoreFullError(Exception):
    pass


class SingleUseStore[T]:
    """Keeps short-lived secrets in memory. take() returns a value only once.

    There is no await inside, so two requests at the same moment cannot take the same value.
    """

    def __init__(
        self, lifetime_seconds: float, max_items: int, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._lifetime = lifetime_seconds
        self._max_items = max_items
        self._clock = clock
        self._items: dict[str, tuple[float, T]] = {}

    def add(self, value: T) -> str:
        now = self._clock()
        # Items are in the order of their expiry, because every lifetime is the same.
        while self._items:
            oldest = next(iter(self._items))
            if self._items[oldest][0] > now:
                break
            del self._items[oldest]
        if len(self._items) >= self._max_items:
            raise StoreFullError
        key = secrets.token_urlsafe(32)
        self._items[key] = (now + self._lifetime, value)
        return key

    def peek(self, key: str) -> T | None:
        item = self._items.get(key)
        return item[1] if item and item[0] > self._clock() else None

    def take(self, key: str) -> T | None:
        value = self.peek(key)
        self._items.pop(key, None)
        return value
