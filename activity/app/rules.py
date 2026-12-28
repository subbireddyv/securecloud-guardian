"""Simple fixed rules, the same for everybody. They need no history."""

from dataclasses import dataclass

import numpy as np

from app.features import ACTIONS, FEATURES, WEEK_EXTRA, Matrix, Measured

# Limits for one 10-minute window and for 24 hours. They were written down before any test.
# A level multiplies all of them, which makes the rules stricter or looser together.
IN_10_MINUTES = {"failed_login": 5, "download": 15, "share": 8, "upload": 40, "removal": 20}
IN_24_HOURS = {"failed_login": 15, "download": 40, "share": 20, "upload": 100, "removal": 50}


def _limits(limits: dict[str, int]) -> Matrix:
    return np.array([limits.get(name, np.inf) for name in ACTIONS])


LIMITS = np.concatenate([_limits(IN_10_MINUTES), _limits(IN_24_HOURS)])
RULES = (
    *(FEATURES.index(f"{name} in 10 minutes") for name in ACTIONS),
    *(FEATURES.index(f"{name} in 24 hours") for name in ACTIONS),
)


@dataclass(frozen=True)
class RuleResult:
    # How many times its limit the activity reached.
    factor: float
    # The measurement of that rule, as a position in FEATURES, and its limit.
    feature: int
    limit: float


def week_rule(measured: Measured) -> RuleResult | None:
    """The only rule that looks at the past of the user. It is for slow copying."""
    if measured.week_high is None:
        return None
    limit = measured.week_high + WEEK_EXTRA
    return RuleResult(measured.week / limit, FEATURES.index("download in 7 days"), limit)


def check_rules(measured: Measured, with_week: bool = False) -> RuleResult:
    """The rule that is the furthest over its limit, or the closest to it."""
    n = len(ACTIONS)
    parts = np.concatenate([measured.now[:n], measured.day[:n]]) / LIMITS
    highest = int(np.argmax(parts))
    counts = RuleResult(float(parts[highest]), RULES[highest], float(LIMITS[highest]))
    week = week_rule(measured) if with_week else None
    return week if week and week.factor > counts.factor else counts
