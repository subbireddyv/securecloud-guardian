"""Says in words what moved the score. Every number comes from the user's own activity."""

import numpy as np

from app.features import ACTION_COLUMNS, ACTIONS, COLUMNS, FEATURES, Measured
from app.model import Model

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
    if index == len(FEATURES) - 1:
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


def explain(model: Model, measured: Measured) -> str:
    """Names the measurement without which the score would drop the most, and a second one."""
    features = measured.features
    without = np.tile(features, (len(features), 1))
    np.fill_diagonal(without, 0)
    raw = -model.forest.score_samples(np.vstack([features, without]))
    # Only something that is more than usual can be a reason.
    drops = np.where(features > 0, raw[0] - raw[1:], -np.inf)
    first, second = np.argsort(-drops, kind="stable")[:2]
    parts = [_describe(int(first), measured)]
    if drops[second] > 0 and drops[second] >= drops[first] / 2:
        parts.append(_describe(int(second), measured))
    text = "; ".join(parts)
    return text[0].upper() + text[1:]
