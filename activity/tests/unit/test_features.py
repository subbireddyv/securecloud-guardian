import numpy as np

from app.features import BINS_PER_DAY, FEATURES, measure, to_matrix
from tests.unit.helpers import NOW, add, user_with_a_past


def feature(name: str, values: np.ndarray) -> float:
    return float(values[FEATURES.index(name)])


def test_events_are_counted_in_their_window() -> None:
    matrix = to_matrix(np.array([0, 0, 2]), np.array([3, 3, 2]), np.array([10.0, 5.0, 7.0]), 3)
    assert matrix[0].tolist() == [0, 0, 0, 2, 0, 0, 0, 15]
    assert matrix[1].sum() == 0
    assert matrix[2].tolist() == [0, 0, 1, 0, 0, 0, 7, 0]


def test_the_usual_amount_is_not_unusual() -> None:
    matrix = user_with_a_past()
    add(matrix, NOW, "download", 3, 1024**2)
    measured = measure(matrix, NOW, 0)
    assert measured.enough
    assert measured.features.max() == 0
    assert measured.now_usual[3] == 3


def test_more_than_usual_stands_out_and_less_does_not() -> None:
    more, less = user_with_a_past(), user_with_a_past()
    add(more, NOW, "download", 40)
    add(less, NOW, "download", 1)
    assert feature("download in 10 minutes", measure(more, NOW, 0).features) > 1
    assert measure(less, NOW, 0).features.max() == 0


def test_each_user_is_compared_with_their_own_past() -> None:
    quiet, busy = user_with_a_past(downloads=1), user_with_a_past(downloads=40)
    for matrix in (quiet, busy):
        add(matrix, NOW, "download", 30)
    name = "download in 10 minutes"
    assert feature(name, measure(quiet, NOW, 0).features) > 1
    assert feature(name, measure(busy, NOW, 0).features) == 0


def test_the_last_24_hours_are_not_part_of_what_is_usual() -> None:
    matrix = user_with_a_past()
    before = measure(matrix, NOW, 0)
    for row in range(NOW - BINS_PER_DAY + 1, NOW):
        add(matrix, row, "download", 500)
    after = measure(matrix, NOW, 0)
    assert after.now_usual.tolist() == before.now_usual.tolist()
    assert after.day_usual.tolist() == before.day_usual.tolist()
    assert after.day[3] == before.day[3] + 500 * (BINS_PER_DAY - 1)


def test_another_time_of_day_stands_out() -> None:
    matrix = user_with_a_past()
    night = NOW + 16 * 6
    longer = np.vstack([matrix, np.zeros((BINS_PER_DAY, matrix.shape[1]))])
    add(longer, night, "login", 1)
    measured = measure(longer, night, 0)
    assert measured.hour == 2
    assert measured.hour_share == 0
    assert feature("hour", measured.features) > 1


def test_the_hour_uses_the_real_time_of_the_first_window() -> None:
    assert measure(user_with_a_past(), NOW, 6).hour == 11


def test_new_users_do_not_have_enough_activity() -> None:
    matrix = user_with_a_past()
    # Only the last six days before the measured ones are left.
    matrix[: NOW - 7 * BINS_PER_DAY + 1] = 0
    assert not measure(matrix, NOW, 0).enough


def test_a_user_with_an_empty_past_can_be_measured() -> None:
    measured = measure(np.zeros((10, 8)), 9, 0)
    assert not measured.enough
    assert np.isfinite(measured.features).all()


def copies(per_day: int, days: int) -> np.ndarray:
    """The usual 3 downloads a day, and more on the last days."""
    matrix = user_with_a_past()
    add(matrix, NOW, "download", 3)
    for day in range(days):
        add(matrix, NOW - day * BINS_PER_DAY, "download", per_day)
    return matrix


def test_slow_copying_stands_out_over_seven_days() -> None:
    usual, slow = measure(copies(0, 0), NOW, 0), measure(copies(12, 7), NOW, 0)
    assert (usual.week, usual.week_usual, usual.week_high) == (21, 21, 21)
    assert feature("download in 7 days", usual.features) == 0
    assert (slow.week, slow.week_usual, slow.week_high) == (105, 21, 21)
    assert feature("download in 7 days", slow.features) == np.log(125 / 41)


def test_the_last_seven_days_need_two_weeks_before_them() -> None:
    for first_day, known in ((7, True), (9, False)):
        matrix = copies(12, 7)
        matrix[: first_day * BINS_PER_DAY] = 0
        measured = measure(matrix, NOW, 0)
        assert (measured.week_high is not None) == known
        assert (feature("download in 7 days", measured.features) > 0) == known
