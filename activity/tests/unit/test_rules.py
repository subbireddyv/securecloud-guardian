import numpy as np
import pytest

from app.features import BINS_PER_DAY, FEATURES, measure
from app.rules import check_rules
from tests.unit.helpers import NOW, add, user_with_a_past


@pytest.mark.parametrize(
    ("action", "count", "name", "factor"),
    [
        ("download", 30, "download in 10 minutes", 2),
        ("failed_login", 5, "failed_login in 10 minutes", 1),
        ("share", 16, "share in 10 minutes", 2),
        ("removal", 60, "removal in 10 minutes", 3),
    ],
)
def test_the_rule_furthest_over_its_limit_counts(
    action: str, count: int, name: str, factor: float
) -> None:
    matrix = np.zeros((BINS_PER_DAY, 8))
    add(matrix, BINS_PER_DAY - 1, action, count)
    # A new user without any past.
    result = check_rules(measure(matrix, BINS_PER_DAY - 1, 0))
    assert (FEATURES[result.feature], result.factor) == (name, factor)


def test_the_rule_for_seven_days_is_used_only_when_asked() -> None:
    matrix = user_with_a_past()
    for day in range(7):
        add(matrix, NOW - day * BINS_PER_DAY, "download", 13)
    measured = measure(matrix, NOW, 0)
    assert FEATURES[check_rules(measured).feature] != "download in 7 days"
    result = check_rules(measured, with_week=True)
    assert FEATURES[result.feature] == "download in 7 days"
    assert result.limit == 41
    assert result.factor == measured.week / 41


def test_seven_days_are_ignored_without_a_past() -> None:
    matrix = np.zeros((BINS_PER_DAY, 8))
    add(matrix, BINS_PER_DAY - 1, "download", 30)
    measured = measure(matrix, BINS_PER_DAY - 1, 0)
    assert check_rules(measured, with_week=True) == check_rules(measured)
