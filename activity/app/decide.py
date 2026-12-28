"""Decides if a score becomes a new warning. The tests with simulated users use this too."""

from app.features import BINS_PER_DAY

# One event is measured many times, so a user gets one warning a day for the same height.
QUIET_BINS = BINS_PER_DAY
CLEARLY_HIGHER = 10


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
