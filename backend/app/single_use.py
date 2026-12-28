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
        self,
        lifetime_seconds: float,
        max_items: int,
        clock: Callable[[], float] = time.monotonic,
        *,
        remember_unused: bool = False,
    ) -> None:
        self._lifetime = lifetime_seconds
        self._max_items = max_items
        self._clock = clock
        self._items: dict[str, tuple[float, T]] = {}
        self._remember_unused = remember_unused
        self._unused: list[T] = []

    def _remove_expired(self) -> None:
        # Items are in the order of their expiry, because every lifetime is the same.
        while self._items:
            oldest = next(iter(self._items))
            if self._items[oldest][0] > self._clock():
                break
            _, value = self._items.pop(oldest)
            if self._remember_unused:
                self._unused.append(value)

    def take_unused(self) -> list[T]:
        """Returns the values that expired and were never taken. Each one is returned once."""
        self._remove_expired()
        unused, self._unused = self._unused, []
        return unused

    def add(self, value: T) -> str:
        self._remove_expired()
        if len(self._items) >= self._max_items:
            raise StoreFullError
        key = secrets.token_urlsafe(32)
        self._items[key] = (self._clock() + self._lifetime, value)
        return key

    def peek(self, key: str) -> T | None:
        item = self._items.get(key)
        return item[1] if item and item[0] > self._clock() else None

    def take(self, key: str) -> T | None:
        value = self.peek(key)
        if value is not None:
            del self._items[key]
        return value
