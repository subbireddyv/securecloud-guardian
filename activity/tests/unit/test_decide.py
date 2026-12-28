from app.decide import is_new_warning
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
