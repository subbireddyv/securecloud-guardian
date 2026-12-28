"""Says in words what the warning is about. Every number comes from the user's own activity."""

import math

import numpy as np

from app.decide import FoundBy
from app.features import ACTION_COLUMNS, ACTIONS, COLUMNS, FEATURES, MODEL_FEATURES, Measured
from app.model import Model
from app.rules import RuleResult

NAMES = {
    "login": ("login", "logins"),
    "failed_login": ("failed login", "failed logins"),
    "upload": ("upload", "uploads"),
    "download": ("download", "downloads"),
    "share": ("share", "shares"),
    "removal": ("file or share removed", "files or shares removed"),
}
BYTES = {"uploaded_bytes": "uploaded", "downloaded_bytes": "downloaded"}


def _size(value: float) -> str:
    for unit in ("bytes", "KB", "MB"):
        if value < 1024:
            return f"{value:.0f} {unit}"
        value /= 1024
    return f"{value:.1f} GB"


def _describe(index: int, measured: Measured) -> str:
    if FEATURES[index] == "download in 7 days":
        past = f"usual is {measured.week_usual:g}" if measured.week_usual else "none before"
        return f"{measured.week:.0f} downloads in 7 days, {past}"
    if FEATURES[index] == "hour":
        hour, share = measured.hour, measured.hour_share
        percent = "none" if share == 0 else "less than 1%" if share < 0.01 else f"{share:.0%}"
        start, end = (hour - 1) % 24, (hour + 2) % 24
        span = f"between {start:02}:00 and {end:02}:00 UTC"
        return f"active {span}, where {percent} of earlier activity was"
    short = index < ACTION_COLUMNS
    column = index if short else index - ACTION_COLUMNS
    value = float((measured.now if short else measured.day)[column])
    usual = float((measured.now_usual if short else measured.day_usual)[column])
    span = "10 minutes" if short else "24 hours"
    name = COLUMNS[column]
    if name in BYTES:
        past = f"usual is {_size(usual)}" if usual else "none before"
        return f"{_size(value)} {BYTES[name]} in {span}, {past}"
    past = f"usual is {usual:g}" if usual else "none before"
    return f"{value:.0f} {NAMES[ACTIONS[column]][value != 1]} in {span}, {past}"


def _reasons_of_the_model(model: Model, measured: Measured) -> list[int]:
    """The measurement without which the score would drop the most, and maybe a second one."""
    features = measured.features[: len(MODEL_FEATURES)]
    without = np.tile(features, (len(features), 1))
    np.fill_diagonal(without, 0)
    raw = -model.forest.score_samples(np.vstack([features, without]))
    # Only something that is more than usual can be a reason.
    drops = np.where(features > 0, raw[0] - raw[1:], -np.inf)
    first, second = (int(index) for index in np.argsort(-drops, kind="stable")[:2])
    if drops[second] > 0 and drops[second] >= drops[first] / 2:
        return [first, second]
    return [first]


def explain(
    model: Model, measured: Measured, found_by: FoundBy, rule: RuleResult, rule_level: float
) -> str:
    """The rule comes first, with its limit. A measurement is never named twice."""
    parts = {}
    if found_by != "model":
        limit = math.ceil(rule.limit * rule_level)
        parts[rule.feature] = f"{_describe(rule.feature, measured)}, the rule warns from {limit}"
    if found_by != "rule":
        for index in _reasons_of_the_model(model, measured):
            parts.setdefault(index, _describe(index, measured))
    text = "; ".join(parts.values())
    return text[0].upper() + text[1:]
