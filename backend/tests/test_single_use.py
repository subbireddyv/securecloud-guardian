import pytest

from app.single_use import SingleUseStore, StoreFullError


class Clock:
    now = 0.0

    def __call__(self) -> float:
        return self.now


def test_a_value_can_be_taken_once() -> None:
    store = SingleUseStore[str](60, 10)
    key = store.add("secret")
    assert store.peek(key) == "secret"
    assert store.take(key) == "secret"
    assert store.take(key) is None
    assert store.take("unknown") is None


def test_values_expire() -> None:
    clock = Clock()
    store = SingleUseStore[str](60, 10, clock)
    key = store.add("secret")
    clock.now = 59.9
    assert store.peek(key) == "secret"
    clock.now = 60
    assert store.peek(key) is None
    assert store.take(key) is None


def test_the_number_of_waiting_values_is_limited() -> None:
    clock = Clock()
    store = SingleUseStore[int](60, 2, clock)
    store.add(1)
    store.add(2)
    with pytest.raises(StoreFullError):
        store.add(3)
    clock.now = 60
    store.add(3)


def test_values_that_were_never_taken_can_be_counted() -> None:
    clock = Clock()
    store = SingleUseStore[str](60, 10, clock, remember_unused=True)
    store.take(store.add("used"))
    late = store.add("late")
    store.add("forgotten")
    assert store.take_unused() == []
    clock.now = 60
    assert store.take(late) is None
    store.add("new")
    assert store.take_unused() == ["late", "forgotten"]
    assert store.take_unused() == []
