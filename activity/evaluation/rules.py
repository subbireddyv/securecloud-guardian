"""Simple fixed rules, the same for everybody. The model has to be compared with something."""

import numpy as np

from app.features import ACTIONS, Matrix, Measured

# Limits for one 10-minute window and for 24 hours. They were written down before any test.
# The factor makes all of them stricter or looser together.
IN_10_MINUTES = {"failed_login": 5, "download": 15, "share": 8, "upload": 40, "removal": 20}
IN_24_HOURS = {"failed_login": 15, "download": 40, "share": 20, "upload": 100, "removal": 50}
# Activity between midnight and 05:00 UTC, if there is at least this much in 10 minutes.
AT_NIGHT = 3
NIGHT_ENDS = 5


def _limits(limits: dict[str, int]) -> Matrix:
    return np.array([limits.get(name, np.inf) for name in ACTIONS])


def factor_of_counts(measured: Measured) -> float:
    """The largest factor with which one of the count rules still gives a warning."""
    n = len(ACTIONS)
    parts = [measured.now[:n] / _limits(IN_10_MINUTES), measured.day[:n] / _limits(IN_24_HOURS)]
    return float(np.max(parts))


def factor_with_night(measured: Measured) -> float:
    counts = factor_of_counts(measured)
    if measured.hour >= NIGHT_ENDS:
        return counts
    return max(counts, float(measured.now[: len(ACTIONS)].sum()) / AT_NIGHT)
