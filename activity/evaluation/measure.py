"""Runs detectors over simulated users and counts what they get right and wrong."""

from collections.abc import Iterator
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from functools import partial

import numpy as np

from app.decide import CLEARLY_HIGHER, Levels, is_new_warning
from app.decide import judge as join
from app.features import BIN_SECONDS, BINS_PER_DAY, Matrix, measure
from app.model import Model
from app.rules import check_rules
from evaluation.simulator import DAY, DAYS, HISTORY, SimulatedUser, bins_to_check, simulate_user

RULES, OLD_MODEL, TOGETHER = "Rules alone", "Old model alone", "Rules and model together"
DETECTORS = (RULES, OLD_MODEL, TOGETHER)

# One false warning a day for 100 users. Chosen before any test.
MOST_FALSE_PER_100_USERS_PER_DAY = 1.0

FACTORS = [round(0.05 * step, 2) for step in range(1, 401)]
SCORES = range(1, 101)


@dataclass(frozen=True)
class Windows:
    """Everything measured for one user. The model has no opinion without enough history."""

    rows: list[int]
    enough: list[bool]
    features: Matrix
    rules: list[float]
    # The same rules and the one for 7 days.
    rules_with_week: list[float]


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
    rules = [check_rules(measured).factor for measured in all_measured]
    return Windows(
        rows,
        [measured.enough for measured in all_measured],
        np.array([measured.features for measured in all_measured]),
        rules,
        [check_rules(measured, with_week=True).factor for measured in all_measured],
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


def score_rules(users: list[MeasuredUser], with_week: bool = False) -> list[Scored]:
    if with_week:
        return [
            Scored(u, u.windows.rules_with_week, u.without_attack.rules_with_week) for u in users
        ]
    return [Scored(u, u.windows.rules, u.without_attack.rules) for u in users]


def score_model(users: list[MeasuredUser], model: Model) -> list[Scored]:
    """-1 where the user has too little history for the model."""
    parts = [windows for user in users for windows in (user.windows, user.without_attack)]
    # All at once, because each call of the forest takes a while.
    features = np.vstack([part.features for part in parts if part.rows])
    values = iter(model.scores(features[:, : len(model.features)]))
    lists = [
        [float(value) if enough else -1.0 for enough, value in zip(part.enough, values)]  # noqa: B905
        for part in parts
    ]
    return [Scored(user, lists[2 * i], lists[2 * i + 1]) for i, user in enumerate(users)]


def join_scores(rules: list[Scored], model: list[Scored], levels: Levels) -> list[Scored]:
    """The shared score of the rules and the model, as the service calculates it."""

    def joined(factors: list[float], scores: list[float]) -> list[float]:
        return [
            join(factor, None if score < 0 else score, levels).score
            for factor, score in zip(factors, scores, strict=True)
        ]

    return [
        Scored(
            rule.user,
            joined(rule.values, other.values),
            joined(rule.values_without_attack, other.values_without_attack),
        )
        for rule, other in zip(rules, model, strict=True)
    ]


def warnings(rows: list[int], values: list[float], level: float, step: float) -> Iterator[int]:
    """A value that is higher by `step` counts as one more warning on the same day."""
    last: tuple[int, float] | None = None
    for row, value in zip(rows, values, strict=True):
        if is_new_warning(value, level, row, last, step):
            last = (row, value)
            yield row


def step_of(detector: str, level: float) -> float:
    """A rule alone warns again at twice its limit. A score needs 10 points more."""
    return level if detector == RULES else CLEARLY_HIGHER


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


def judge(users: list[Scored], level: float, step: float) -> Result:
    result = Result(Counts(), {})
    for scored in users:
        user = scored.user
        given = list(warnings(user.windows.rows, scored.values, level, step))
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
            for row in warnings(user.without_attack.rows, scored.values_without_attack, level, step)
        )
        entry = result.attacks.setdefault(user.attack, {"attacks": 0, "found": 0, "by_chance": 0})
        entry["attacks"] += 1
        entry["found"] += found > 0
        entry["by_chance"] += by_chance
    return result


def is_quiet(result: Result, share: float = 1.0) -> bool:
    return result.counts.false_rate <= share * MOST_FALSE_PER_100_USERS_PER_DAY


def choose_level(
    users: list[Scored], detector: str, levels: list[float], share: float = 1.0
) -> float:
    """The lowest level that keeps the false warnings within this share of the limit."""
    for level in levels:
        if is_quiet(judge(users, level, step_of(detector, level)), share):
            return level
    raise ValueError(f"No level is quiet enough for {detector}")


def choose_levels_together(
    rules: list[Scored], model: list[Scored], share: float, with_week: bool
) -> Levels:
    """The rules get a share of the limit, and the model what is left of it."""
    rule = choose_level(rules, RULES, FACTORS, share)
    for score in SCORES:
        levels = Levels(rule, score, model_can_warn=True, week_rule=with_week)
        if is_quiet(judge(join_scores(rules, model, levels), score, CLEARLY_HIGHER)):
            return levels
    raise ValueError("No level is quiet enough for both")
