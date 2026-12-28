"""Joins the rules and the model, and decides if there is a new warning.

The tests with simulated users use this too.
"""

import math
from dataclasses import dataclass
from typing import Literal

from app.features import BINS_PER_DAY

# One event is measured many times, so a user gets one warning a day for the same height.
QUIET_BINS = BINS_PER_DAY
CLEARLY_HIGHER = 10

FoundBy = Literal["rule", "model", "both"]


@dataclass(frozen=True)
class Levels:
    """Where a warning starts. All of it was chosen on simulated users."""

    # The factor for the limits of the rules.
    rule: float
    # A score from 0 to 100. Warnings of the rules start at the same score.
    model: int
    # If not, only a rule can start a warning, and the model only says if it agrees.
    model_can_warn: bool
    # If the rule for downloads in 7 days is used.
    week_rule: bool


@dataclass(frozen=True)
class Finding:
    score: int
    # None if there is nothing to warn about.
    found_by: FoundBy | None


# Chosen in the second training, see results/activity-second-training.json.
TOGETHER = Levels(rule=2.1, model=48, model_can_warn=True, week_rule=True)
# Written down before the final test, for the case that both together are not better.
RULES_FIRST = Levels(rule=1.85, model=48, model_can_warn=False, week_rule=False)

# In the final test, both together were not better than the rules alone.
LEVELS = RULES_FIRST


def rule_score(factor: float, levels: Levels) -> float:
    """At its limit, a rule has the score where warnings start. At twice the limit, it is half
    of the way from there to 100."""
    times = factor / levels.rule
    if times < 1:
        return levels.model * times
    return 100 - (100 - levels.model) / times


def judge(factor: float, model_score: float | None, levels: Levels) -> Finding:
    """`model_score` is None for users with too little history for the model."""
    by_rule = factor >= levels.rule
    by_model = model_score is not None and model_score >= levels.model
    score = rule_score(factor, levels)
    if levels.model_can_warn and model_score is not None:
        score = max(score, model_score)
    found_by: FoundBy | None = None
    if by_rule:
        found_by = "both" if by_model else "rule"
    elif by_model and levels.model_can_warn:
        found_by = "model"
    return Finding(math.floor(score), found_by)


def together(first: FoundBy, second: FoundBy) -> FoundBy:
    return first if first == second else "both"


def is_new_warning(
    score: float,
    level: float,
    window: int,
    last: tuple[int, float] | None,
    clearly_higher: float = CLEARLY_HIGHER,
) -> bool:
    """`last` is the window and the score of the user's latest warning."""
    if score < level:
        return False
    if last is None or window - last[0] >= QUIET_BINS:
        return True
    return score >= last[1] + clearly_higher
