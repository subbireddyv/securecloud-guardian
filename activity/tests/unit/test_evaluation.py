import inspect

import numpy as np
import pytest

from app.features import ACTION_COLUMNS, BIN_SECONDS, BINS_PER_DAY
from evaluation import train
from evaluation.measure import (
    COUNTS,
    MODEL,
    MeasuredUser,
    Scored,
    Windows,
    choose_level,
    judge,
    measure_users,
    warnings,
)
from evaluation.simulator import (
    ATTACKS,
    DAYS,
    HELD_BACK_ATTACKS,
    HISTORY,
    KNOWN_ATTACKS,
    simulate_user,
)


def test_the_same_seed_repeats_a_user_and_another_seed_does_not() -> None:
    first, again, other = simulate_user(5, 1), simulate_user(5, 1), simulate_user(6, 1)
    assert np.array_equal(first.matrix, again.matrix)
    assert not np.array_equal(first.matrix, other.matrix)


@pytest.mark.parametrize("name", ATTACKS)
def test_an_attack_only_adds_activity_in_its_time(name: str) -> None:
    for number in range(20):
        user, normal = simulate_user(5, number, name), simulate_user(5, number)
        assert user.attack is not None
        assert np.array_equal(user.normal, normal.matrix)
        added = user.matrix - user.normal
        assert added.min() >= 0
        rows = np.flatnonzero(added[:, :ACTION_COLUMNS].any(axis=1))
        assert rows.size > 0
        assert rows[0] >= HISTORY * BINS_PER_DAY - BINS_PER_DAY
        assert rows[-1] < DAYS * BINS_PER_DAY
        assert rows[-1] * BIN_SECONDS <= user.attack.end + 86_400


def test_the_held_back_attacks_are_not_used_for_training() -> None:
    assert len(HELD_BACK_ATTACKS) == 2
    assert not set(KNOWN_ATTACKS) & set(HELD_BACK_ATTACKS)
    source = inspect.getsource(train)
    assert "HELD_BACK" not in source
    assert "ATTACKS" not in source.replace("KNOWN_ATTACKS", "")
    # The final test has its own users too.
    from evaluation.final import SEEDS

    assert not {train.TRAINING_SEED, train.LEVEL_SEED, train.CHECK_SEED} & set(SEEDS)


def scored(rows: list[int], values: list[float], period: tuple[int, int] | None) -> Scored:
    empty = np.zeros((len(rows), 1))
    windows = Windows(rows, [True] * len(rows), empty, {})
    nothing = Windows([], [], np.zeros((0, 1)), {})
    attack = "mass download" if period else None
    user = MeasuredUser("x", 10, attack, period, windows, nothing if period else windows)
    return Scored(user, values, [] if period else values)


def test_warnings_are_judged_by_the_time_of_the_attack() -> None:
    result = judge(
        [
            scored([0, 500, 1000], [90, 90, 90], (400, 600)),
            scored([0, 1], [90, 10], None),
            scored([500], [10], (400, 600)),
        ],
        MODEL,
        50,
    )
    assert result.counts.true_warnings == 1
    assert result.counts.false_warnings == 3
    assert result.counts.user_days == 30
    assert result.counts.false_rate == 10
    assert result.attacks["mass download"] == {"attacks": 2, "found": 1, "by_chance": 0}


def test_the_level_is_the_lowest_quiet_one() -> None:
    users = [scored([0], [float(value)], None) for value in range(100)]
    # 1000 user-days allow 10 false warnings.
    assert choose_level(users, MODEL, [float(level) for level in range(1, 101)]) == 90


def test_a_rule_warns_again_at_twice_its_limit() -> None:
    assert list(warnings([1, 2, 3], [2.0, 3.0, 4.0], COUNTS, 2.0)) == [1, 3]


def test_the_model_and_the_rules_see_the_same_windows() -> None:
    users = measure_users(5, 20, (), 0)
    assert all(
        len(user.windows.rows) == len(user.windows.features) == len(user.windows.rules[COUNTS])
        for user in users
        if user.windows.rows
    )
