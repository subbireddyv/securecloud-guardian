"""Makes up activity for users who do not exist. No real person is behind any of it.

The numbers here are guesses about how people could behave. They decide how good the
results look, so the results say little about real users.
"""

from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np
from numpy.random import Generator, SeedSequence, default_rng

from app.features import ACTIONS, BIN_SECONDS, BINS_PER_DAY, Matrix, to_matrix

HISTORY = 28
TESTED_DAYS = 14
DAYS = HISTORY + TESTED_DAYS
DAY = 86_400.0
LOGIN, FAILED, UPLOAD, DOWNLOAD, SHARE, REMOVAL = range(len(ACTIONS))

# The last two were held back in the first test, and are known since then.
KNOWN_ATTACKS = ("password guessing", "mass download", "mass sharing", "odd hours", "slow copying")
# Used only in the final test. Not in the training, the choice of the levels or the variants.
HELD_BACK_ATTACKS = ("mass deletion", "slow password guessing")


@dataclass(frozen=True)
class Kind:
    """How one kind of user behaves. Each user gets own values around these."""

    sessions_per_day: float
    weekend: float
    # Hours of the day, UTC, around which sessions start, and how far they spread.
    hours: tuple[float, ...]
    spread: float
    uploads: float
    downloads: float
    shares: float
    removals: float
    # Median size of a file in MB.
    megabytes: float
    # Chance per day of something unusual but harmless.
    surprise: float


KINDS = {
    "office worker": Kind(1.6, 0.08, (9, 13), 1.5, 1.0, 3.0, 0.4, 0.3, 1, 0.02),
    "team lead": Kind(2.5, 0.2, (8, 14, 20), 1.8, 1.5, 5.0, 2.0, 0.5, 1, 0.03),
    "photographer": Kind(0.9, 1.3, (11, 19), 3.0, 14.0, 3.0, 1.2, 2.0, 12, 0.03),
    "occasional user": Kind(0.4, 1.0, (18,), 3.0, 0.8, 1.2, 0.2, 0.1, 2, 0.01),
    "shift worker": Kind(1.2, 1.0, (6, 14, 22), 2.0, 0.8, 2.5, 0.3, 0.2, 1, 0.02),
}


@dataclass
class Activity:
    times: list[float] = field(default_factory=list)
    actions: list[int] = field(default_factory=list)
    sizes: list[float] = field(default_factory=list)

    def add(self, time: float, action: int, size: float = 0) -> None:
        if 0 <= time < DAYS * DAY:
            self.times.append(time)
            self.actions.append(action)
            self.sizes.append(size)

    def matrix(self) -> Matrix:
        bins = (np.array(self.times) // BIN_SECONDS).astype(np.int64)
        return to_matrix(
            bins,
            np.array(self.actions, dtype=np.int64),
            np.array(self.sizes, dtype=np.float64),
            DAYS * BINS_PER_DAY,
        )


@dataclass(frozen=True)
class Attack:
    name: str
    start: float
    end: float
    activity: Activity


@dataclass(frozen=True)
class SimulatedUser:
    kind: str
    normal: Matrix
    # With the attack, or the same as `normal` without one.
    matrix: Matrix
    attack: Attack | None


@dataclass(frozen=True)
class Person:
    kind: Kind
    hours: tuple[float, ...]
    spread: float
    first_day: int

    def session_start(self, rng: Generator, day: int) -> float:
        return float((day + (rng.choice(self.hours) + rng.normal(0, self.spread)) / 24) * DAY)

    def file_size(self, rng: Generator) -> float:
        return float(min(512, rng.lognormal(np.log(self.kind.megabytes), 1.2)) * 1024**2)


def _some(rng: Generator, mean: float) -> int:
    """Uneven, because people often do nothing and sometimes a lot."""
    return int(rng.poisson(rng.gamma(1.0, mean))) if mean > 0 else 0


def _session(activity: Activity, person: Person, rng: Generator, start: float) -> None:
    if rng.random() < 0.08:
        # A typing mistake or a forgotten password.
        for number in range(int(rng.geometric(0.55))):
            activity.add(start - 20 * (number + 1), FAILED)
    activity.add(start, LOGIN)
    length = rng.lognormal(np.log(12 * 60), 0.9)
    kind = person.kind
    for action, mean in (
        (UPLOAD, kind.uploads),
        (DOWNLOAD, kind.downloads),
        (SHARE, kind.shares),
        (REMOVAL, kind.removals),
    ):
        for _ in range(_some(rng, mean)):
            size = person.file_size(rng) if action in (UPLOAD, DOWNLOAD) else 0
            activity.add(start + rng.uniform(0, length), action, size)


def _surprise(activity: Activity, person: Person, rng: Generator, day: int) -> None:
    """Harmless, but not usual for this user. A good detector should stay quiet, and may not."""
    start = person.session_start(rng, day)
    match rng.integers(5):
        case 0:  # A backup of many files to a new computer.
            activity.add(start, LOGIN)
            for _ in range(int(rng.integers(20, 80))):
                activity.add(start + rng.uniform(0, 1800), DOWNLOAD, person.file_size(rng))
        case 1:  # A project is handed over to colleagues.
            activity.add(start, LOGIN)
            for _ in range(int(rng.integers(8, 30))):
                activity.add(start + rng.uniform(0, 1800), SHARE)
        case 2:  # A forgotten password.
            for _ in range(int(rng.integers(5, 15))):
                activity.add(start + rng.uniform(0, 900), FAILED)
        case 3:  # Cleaning up.
            activity.add(start, LOGIN)
            for _ in range(int(rng.integers(10, 60))):
                activity.add(start + rng.uniform(0, 1200), REMOVAL)
        case _:  # Work at another time of the day, for example on a journey.
            _session(activity, person, rng, start + rng.uniform(6, 18) * 3600)


def _new_person(rng: Generator) -> tuple[str, Person]:
    name = str(rng.choice(list(KINDS), p=[0.4, 0.1, 0.1, 0.3, 0.1]))
    kind = KINDS[name]

    def vary(value: float) -> float:
        return float(value * rng.lognormal(0, 0.5))

    own = Kind(
        vary(kind.sessions_per_day),
        kind.weekend,
        kind.hours,
        kind.spread,
        vary(kind.uploads),
        vary(kind.downloads),
        vary(kind.shares),
        vary(kind.removals),
        vary(kind.megabytes),
        kind.surprise,
    )
    zone = rng.normal(0, 2)
    # One user in ten is new, and has little or no history when the test begins.
    first_day = int(rng.integers(HISTORY - 5, DAYS - 3)) if rng.random() < 0.1 else 0
    return name, Person(own, tuple(hour + zone for hour in kind.hours), kind.spread, first_day)


def _normal_activity(person: Person, rng: Generator) -> Activity:
    activity = Activity()
    for day in range(person.first_day, DAYS):
        rate = person.kind.sessions_per_day * (person.kind.weekend if day % 7 >= 5 else 1)
        for _ in range(int(rng.poisson(rate))):
            _session(activity, person, rng, person.session_start(rng, day))
        if rng.random() < person.kind.surprise:
            _surprise(activity, person, rng, day)
    return activity


def _password_guessing(person: Person, rng: Generator, start: float) -> tuple[Activity, float]:
    activity, tries = Activity(), int(rng.lognormal(np.log(60), 0.8)) + 5
    gap = 60 / rng.uniform(1, 10)
    for number in range(tries):
        activity.add(start + number * gap, FAILED)
    return activity, start + tries * gap


def _mass(
    action: int, median: float
) -> Callable[[Person, Generator, float], tuple[Activity, float]]:
    def attack(person: Person, rng: Generator, start: float) -> tuple[Activity, float]:
        activity, length = Activity(), rng.uniform(5, 60) * 60
        activity.add(start, LOGIN)
        for _ in range(int(rng.lognormal(np.log(median), 0.6)) + 5):
            size = person.file_size(rng) if action == DOWNLOAD else 0
            activity.add(start + rng.uniform(0, length), action, size)
        return activity, start + length

    return attack


def _odd_hours(person: Person, rng: Generator, start: float) -> tuple[Activity, float]:
    """A stolen account that is used like its owner uses it, but when the owner sleeps."""
    activity, day = Activity(), int(start // DAY)
    grid = np.arange(0, 24, 0.5)
    gaps = np.min([np.minimum((grid - h) % 24, (h - grid) % 24) for h in person.hours], axis=0)
    quiet = float(grid[int(np.argmax(gaps))])
    begin = (day + quiet / 24) * DAY
    nights = int(rng.integers(1, 4))
    for night in range(nights):
        when = begin + night * DAY + rng.normal(0, 1800)
        activity.add(when, LOGIN)
        for _ in range(1 + _some(rng, person.kind.downloads)):
            activity.add(when + rng.uniform(0, 1200), DOWNLOAD, person.file_size(rng))
    return activity, begin + (nights - 1) * DAY + 3600


def _slow_copying(person: Person, rng: Generator, start: float) -> tuple[Activity, float]:
    """A few more downloads every day, at the owner's usual hours."""
    activity, day, days = Activity(), int(start // DAY), int(rng.integers(5, 11))
    each = int(rng.integers(4, 16))
    for number in range(days):
        begin = person.session_start(rng, day + number)
        activity.add(begin, LOGIN)
        for _ in range(each):
            activity.add(begin + rng.uniform(0, 4 * 3600), DOWNLOAD, person.file_size(rng))
    return activity, (day + days) * DAY


def _slow_password_guessing(person: Person, rng: Generator, start: float) -> tuple[Activity, float]:
    """A few wrong passwords every day, spread over day and night."""
    activity, days, each = Activity(), int(rng.integers(3, 11)), int(rng.integers(5, 21))
    for _ in range(days * each):
        activity.add(start + rng.uniform(0, days * DAY), FAILED)
    return activity, start + days * DAY


ATTACKS = {
    "password guessing": _password_guessing,
    "mass download": _mass(DOWNLOAD, 60),
    "mass sharing": _mass(SHARE, 30),
    "odd hours": _odd_hours,
    "slow copying": _slow_copying,
    "mass deletion": _mass(REMOVAL, 40),
    "slow password guessing": _slow_password_guessing,
}
assert tuple(ATTACKS) == KNOWN_ATTACKS + HELD_BACK_ATTACKS  # noqa: S101


def simulate_user(seed: int, number: int, attack_name: str | None = None) -> SimulatedUser:
    """Another seed always gives other users. The attack does not change the normal activity."""
    normal_seed, attack_seed = SeedSequence([seed, number]).spawn(2)
    rng = default_rng(normal_seed)
    name, person = _new_person(rng)
    normal = _normal_activity(person, rng)
    if attack_name is None:
        matrix = normal.matrix()
        return SimulatedUser(name, matrix, matrix, None)

    rng = default_rng(attack_seed)
    start = max(HISTORY, person.first_day) * DAY
    start = float(rng.uniform(start, max(start + DAY, (DAYS - 11) * DAY)))
    activity, end = ATTACKS[attack_name](person, rng, start)
    attack = Attack(attack_name, start, end, activity)
    return SimulatedUser(name, normal.matrix(), normal.matrix() + activity.matrix(), attack)


def bins_to_check(matrix: Matrix) -> list[int]:
    """The windows of the tested days in which the user did something."""
    active = np.flatnonzero(matrix[:, : len(ACTIONS)].any(axis=1))
    return [int(row) for row in active if row >= HISTORY * BINS_PER_DAY]
