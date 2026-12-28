import pytest

from app.decide import Levels, is_new_warning, judge, together
from app.features import BINS_PER_DAY


def test_a_low_score_is_no_warning() -> None:
    assert not is_new_warning(39, 40, 1000, None)
    assert is_new_warning(40, 40, 1000, None)


def test_the_same_event_does_not_warn_twice() -> None:
    assert not is_new_warning(65, 40, 1001, (1000, 60))
    assert is_new_warning(65, 40, 1000 + BINS_PER_DAY, (1000, 60))


def test_a_clearly_higher_score_warns_again() -> None:
    # Otherwise somebody could cause a harmless warning first and then have a quiet day.
    assert is_new_warning(70, 40, 1001, (1000, 60))


LEVELS = Levels(rule=2.0, model=40, model_can_warn=True, week_rule=True)
RULES_FIRST = Levels(rule=2.0, model=40, model_can_warn=False, week_rule=False)


@pytest.mark.parametrize(
    ("factor", "model_score", "found_by", "score"),
    [
        (1.9, 39, None, 39),
        (2.0, 0, "rule", 40),
        (0, 40, "model", 40),
        (2.0, 60, "both", 60),
        (4.0, 60, "both", 70),
        (1000, None, "rule", 99),
        # A new user, for whom the model has no opinion.
        (1.0, None, None, 20),
    ],
)
def test_a_warning_says_what_found_it(
    factor: float, model_score: float | None, found_by: str | None, score: int
) -> None:
    finding = judge(factor, model_score, LEVELS)
    assert (finding.found_by, finding.score) == (found_by, score)


def test_the_model_can_be_only_a_second_opinion() -> None:
    assert judge(0, 90, RULES_FIRST).found_by is None
    assert judge(0, 90, RULES_FIRST).score == 0
    assert judge(2, 90, RULES_FIRST).found_by == "both"
    assert judge(2, 10, RULES_FIRST).found_by == "rule"


@pytest.mark.parametrize("levels", [LEVELS, RULES_FIRST])
def test_the_score_reaches_the_level_exactly_when_something_was_found(levels: Levels) -> None:
    for step in range(80):
        for model_score in (None, *range(0, 101, 5)):
            finding = judge(step / 20, model_score, levels)
            assert (finding.score >= levels.model) == (finding.found_by is not None)
            assert 0 <= finding.score <= 100


def test_two_findings_of_one_event_are_joined() -> None:
    assert together("rule", "rule") == "rule"
    assert together("rule", "model") == "both"
    assert together("both", "model") == "both"
