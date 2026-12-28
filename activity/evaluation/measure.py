"""Runs detectors over simulated users and counts what they get right and wrong."""

from collections.abc import Iterator
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from functools import partial

import numpy as np

from app.decide import CLEARLY_HIGHER, is_new_warning
from app.features import BIN_SECONDS, BINS_PER_DAY, Matrix, measure
from app.model import Model
from evaluation.rules import factor_of_counts, factor_with_night
from evaluation.simulator import DAY, DAYS, HISTORY, SimulatedUser, bins_to_check, simulate_user

MODEL, COUNTS, NIGHT = "Isolation Forest", "Fixed rules, counts", "Fixed rules, counts and night"
DETECTORS = (MODEL, COUNTS, NIGHT)

# One false warning a day for 100 users. Chosen before any test.
MOST_FALSE_PER_100_USERS_PER_DAY = 1.0


@dataclass(frozen=True)
class Windows:
    """Everything measured for one user. The model has no opinion without enough history."""

    rows: list[int]
    enough: list[bool]
    features: Matrix
    rules: dict[str, list[float]]


@dataclass(frozen=True)
class MeasuredUser:
    kind: str
    days: int
    attack: str | None
    # First and last window in which a warning counts as found.
    period: tuple[int, int] | None
    windows: Windows
    # The same user in the same days, without the attack.
    without_attack: Windows


def _windows(matrix: Matrix) -> Windows:
    rows = bins_to_check(matrix)
    # Row 0 is a Monday, midnight UTC.
    all_measured = [measure(matrix, row, 0) for row in rows]
    return Windows(
        rows,
        [measured.enough for measured in all_measured],
        np.array([measured.features for measured in all_measured]),
        {
            COUNTS: [factor_of_counts(measured) for measured in all_measured],
            NIGHT: [factor_with_night(measured) for measured in all_measured],
        },
    )


def _days_present(user: SimulatedUser) -> int:
    first = int(np.flatnonzero(user.normal.any(axis=1))[0]) if user.normal.any() else 0
    return DAYS - max(HISTORY, first // BINS_PER_DAY)


def _measure_user(seed: int, job: tuple[int, str | None]) -> MeasuredUser:
    user = simulate_user(seed, *job)
    windows = _windows(user.matrix)
    if user.attack is None:
        return MeasuredUser(user.kind, _days_present(user), None, None, windows, windows)
    # The activity of an attack stays in the last 24 hours for a day after it.
    period = (int(user.attack.start // BIN_SECONDS), int((user.attack.end + DAY) // BIN_SECONDS))
    return MeasuredUser(
        user.kind, _days_present(user), user.attack.name, period, windows, _windows(user.normal)
    )


def measure_users(seed: int, count: int, attacks: tuple[str, ...], each: int) -> list[MeasuredUser]:
    """The first users are attacked. Who they are is random, because every user is."""
    names: list[str | None] = [name for name in attacks for _ in range(each)]
    jobs = [(number, names[number] if number < len(names) else None) for number in range(count)]
    with ProcessPoolExecutor() as pool:
        return list(pool.map(partial(_measure_user, seed), jobs, chunksize=16))


@dataclass(frozen=True)
class Scored:
    user: MeasuredUser
    values: list[float]
    values_without_attack: list[float]


def score(users: list[MeasuredUser], detector: str, model: Model | None) -> list[Scored]:
    """The scores of the model, or the factors of the rules, for every window."""
    if detector != MODEL or model is None:
        return [
            Scored(user, user.windows.rules[detector], user.without_attack.rules[detector])
            for user in users
        ]
    parts = [windows for user in users for windows in (user.windows, user.without_attack)]
    # All at once, because each call of the forest takes a while.
    values = iter(model.scores(np.vstack([part.features for part in parts if part.rows])))
    lists = [
        [value if enough else -1.0 for enough, value in zip(part.enough, values, strict=False)]
        for part in parts
    ]
    return [Scored(user, lists[2 * i], lists[2 * i + 1]) for i, user in enumerate(users)]


def warnings(rows: list[int], values: list[float], detector: str, level: float) -> Iterator[int]:
    """A rule warns again on the same day at twice its limit. The model needs 10 points more."""
    last: tuple[int, float] | None = None
    step = CLEARLY_HIGHER if detector == MODEL else level
    for row, value in zip(rows, values, strict=True):
        if is_new_warning(value, level, row, last, step):
            last = (row, value)
            yield row


@dataclass
class Counts:
    user_days: int = 0
    true_warnings: int = 0
    false_warnings: int = 0

    @property
    def false_rate(self) -> float:
        return 100 * self.false_warnings / self.user_days


@dataclass
class Result:
    counts: Counts
    # For each attack: how many there were, were found, and would be "found" without the attack.
    attacks: dict[str, dict[str, int]]


def judge(users: list[Scored], detector: str, level: float) -> Result:
    result = Result(Counts(), {})
    for scored in users:
        user = scored.user
        given = list(warnings(user.windows.rows, scored.values, detector, level))
        result.counts.user_days += user.days
        if user.attack is None or user.period is None:
            result.counts.false_warnings += len(given)
            continue
        first, last = user.period
        found = sum(first <= row <= last for row in given)
        result.counts.true_warnings += found
        result.counts.false_warnings += len(given) - found
        by_chance = any(
            first <= row <= last
            for row in warnings(
                user.without_attack.rows, scored.values_without_attack, detector, level
            )
        )
        entry = result.attacks.setdefault(user.attack, {"attacks": 0, "found": 0, "by_chance": 0})
        entry["attacks"] += 1
        entry["found"] += found > 0
        entry["by_chance"] += by_chance
    return result


def choose_level(users: list[Scored], detector: str, levels: list[float]) -> float:
    """The lowest level that keeps the false warnings within the limit."""
    for level in levels:
        rate = judge(users, detector, level).counts.false_rate
        if rate <= MOST_FALSE_PER_100_USERS_PER_DAY:
            return level
    raise ValueError(f"No level is quiet enough for {detector}")
