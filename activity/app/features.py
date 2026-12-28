"""Turns the activity of one user into numbers, always compared with that user's own past.

The service, the training and the tests all use this file, so they measure the same thing.
"""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

Matrix = NDArray[np.float64]

BIN_SECONDS = 600
BINS_PER_DAY = 144
HISTORY_DAYS = 27
# The last 24 hours are measured, so the history ends before them.
BINS_NEEDED = (HISTORY_DAYS + 1) * BINS_PER_DAY

ACTIONS = ("login", "failed_login", "upload", "download", "share", "removal")
# The columns of a matrix: how often each action happened, then the bytes.
COLUMNS = (*ACTIONS, "uploaded_bytes", "downloaded_bytes")
ACTION_COLUMNS = len(ACTIONS)
BYTE_COLUMN = {
    "upload": COLUMNS.index("uploaded_bytes"),
    "download": COLUMNS.index("downloaded_bytes"),
}

FEATURES = (
    *(f"{name} in 10 minutes" for name in ACTIONS),
    *(f"{name} in 24 hours" for name in COLUMNS),
    "hour",
    "download in 7 days",
)
# The last measurement is for a rule. The model did not find more with it.
MODEL_FEATURES = FEATURES[:-1]

MIN_ACTIVE_DAYS = 7
MIN_ACTIONS = 20

WEEK = 7
# Before the last 7 days. With less, a new user who just started would look like a slow copier.
MIN_DAYS_BEFORE_WEEK = 14
# More than for a day, because a week adds up small changes.
WEEK_EXTRA = 20

# Added before a ratio is taken, so that a few actions instead of none are not very unusual.
EXTRA = np.array([6.0] * ACTION_COLUMNS + [10e6, 10e6])


@dataclass(frozen=True)
class Measured:
    """What happened up to the end of one 10-minute window, and what is usual for the user."""

    enough: bool
    features: Matrix
    now: Matrix
    now_usual: Matrix
    day: Matrix
    day_usual: Matrix
    hour: int
    # The share of the user's earlier active windows within an hour of this time of day.
    hour_share: float
    # Downloads in the last 7 days, and in the 7-day periods before them.
    week: float
    week_usual: float
    # None if there are not enough earlier days to compare with.
    week_high: float | None


def to_matrix(
    bins: NDArray[np.int64], actions: NDArray[np.int64], sizes: Matrix, length: int
) -> Matrix:
    """One row for each 10-minute window, starting with window 0."""
    matrix = np.zeros((length, len(COLUMNS)))
    np.add.at(matrix, (bins, actions), 1)
    for name, column in BYTE_COLUMN.items():
        chosen = actions == ACTIONS.index(name)
        np.add.at(matrix, (bins[chosen], column), sizes[chosen])
    return matrix


def _usual_and_high(values: Matrix) -> tuple[Matrix, Matrix]:
    """The median and the 90th percentile of the windows in which something happened."""
    usual, high = np.zeros(values.shape[1]), np.zeros(values.shape[1])
    for column in range(values.shape[1]):
        used = np.sort(values[values[:, column] > 0, column])
        if used.size:
            usual[column] = np.median(used)
            high[column] = used[int(0.9 * (used.size - 1) + 0.5)]
    return usual, high


def _weeks(matrix: Matrix, row: int) -> tuple[float, float, float | None]:
    """The downloads of the last 7 days, and the usual and a high value of the user before that."""
    downloads = matrix[:, ACTIONS.index("download")]
    start = row - WEEK * BINS_PER_DAY + 1
    week = float(downloads[max(0, start) : row + 1].sum())
    oldest = row - BINS_NEEDED + 1
    before = matrix[max(0, oldest) : max(0, start)]
    active = np.flatnonzero(before[:, :ACTION_COLUMNS].any(axis=1))
    if not active.size or len(before) - active[0] < MIN_DAYS_BEFORE_WEEK * BINS_PER_DAY:
        return week, 0.0, None
    # Every 7 days in a row, one day apart, from the first day of the user on.
    before = downloads[max(0, oldest) : start][active[0] :]
    days = before[len(before) % BINS_PER_DAY :].reshape(-1, BINS_PER_DAY).sum(axis=1)
    periods = np.convolve(days, np.ones(WEEK), "valid").reshape(-1, 1)
    usual, high = _usual_and_high(periods)
    return week, float(usual[0]), float(high[0])


def measure(matrix: Matrix, row: int, first_bin: int) -> Measured:
    """`row` is the window to measure. `first_bin` is the window number of row 0 since 1970, UTC."""
    day_start = row - BINS_PER_DAY + 1
    now, day = matrix[row], matrix[max(0, day_start) : row + 1].sum(axis=0)
    history = matrix[max(0, day_start - HISTORY_DAYS * BINS_PER_DAY) : max(0, day_start)]
    # Whole days, counted back from the start of the last 24 hours.
    whole = history[len(history) % BINS_PER_DAY :]
    days = whole.reshape(-1, BINS_PER_DAY, len(COLUMNS)).sum(axis=1)

    now_usual, now_high = _usual_and_high(history)
    day_usual, day_high = _usual_and_high(days)

    active = np.flatnonzero(history[:, :ACTION_COLUMNS].any(axis=1))
    hour = (first_bin + row) // 6 % 24
    offset = first_bin + max(0, day_start - HISTORY_DAYS * BINS_PER_DAY)
    distance = np.abs((active + offset) // 6 % 24 - hour)
    near = int((np.minimum(distance, 24 - distance) <= 1).sum())
    # Compared with activity spread evenly over the day, where 3 of 24 hours are near.
    rarity = max(0.0, -np.log((near + 0.5) / (active.size * 3 / 24 + 0.5)))

    week, week_usual, week_high = _weeks(matrix, row)
    week_ratio = (
        max(0.0, np.log((week + WEEK_EXTRA) / (week_high + WEEK_EXTRA)))
        if week_high is not None
        else 0.0
    )

    n = ACTION_COLUMNS
    # Less than usual is never a reason to warn, so it counts as zero.
    now_ratio = np.maximum(0, np.log((now + EXTRA) / (now_high + EXTRA)))[:n]
    day_ratio = np.maximum(0, np.log((day + EXTRA) / (day_high + EXTRA)))
    return Measured(
        enough=bool(
            days[:, :n].any(axis=1).sum() >= MIN_ACTIVE_DAYS and history[:, :n].sum() >= MIN_ACTIONS
        ),
        features=np.concatenate([now_ratio, day_ratio, [rarity, week_ratio]]),
        now=now,
        now_usual=now_usual,
        day=day,
        day_usual=day_usual,
        hour=int(hour),
        hour_share=near / active.size if active.size else 0.0,
        week=week,
        week_usual=week_usual,
        week_high=week_high,
    )
