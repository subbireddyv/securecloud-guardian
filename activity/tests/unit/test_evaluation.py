import inspect
import json
from pathlib import Path

import numpy as np
import pytest

from app.decide import CLEARLY_HIGHER, RULES_FIRST, TOGETHER, Levels
from app.features import ACTION_COLUMNS, BIN_SECONDS, BINS_PER_DAY
from app.model_hash import MODEL_SHA256
from evaluation import train
from evaluation.final import compare
from evaluation.measure import (
    OLD_MODEL,
    RULES,
    Counts,
    MeasuredUser,
    Result,
    Scored,
    Windows,
    choose_level,
    join_scores,
    judge,
    measure_users,
    step_of,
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

    # The first test used the seeds 1 to 3 and 1001 to 1010.
    used = {train.TRAINING_SEED, train.LEVEL_SEED, train.CHECK_SEED, *SEEDS}
    assert len(used) == 13
    assert not used & {1, 2, 3, *range(1001, 1011)}
    assert not {train.TRAINING_SEED, train.LEVEL_SEED, train.CHECK_SEED} & set(SEEDS)


def scored(rows: list[int], values: list[float], period: tuple[int, int] | None) -> Scored:
    empty = np.zeros((len(rows), 1))
    windows = Windows(rows, [True] * len(rows), empty, [], [])
    nothing = Windows([], [], np.zeros((0, 1)), [], [])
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
        50,
        CLEARLY_HIGHER,
    )
    assert result.counts.true_warnings == 1
    assert result.counts.false_warnings == 3
    assert result.counts.user_days == 30
    assert result.counts.false_rate == 10
    assert result.attacks["mass download"] == {"attacks": 2, "found": 1, "by_chance": 0}


def test_the_level_is_the_lowest_quiet_one() -> None:
    users = [scored([0], [float(value)], None) for value in range(100)]
    # 1000 user-days allow 10 false warnings.
    assert choose_level(users, OLD_MODEL, [float(level) for level in range(1, 101)]) == 90


def test_a_rule_warns_again_at_twice_its_limit() -> None:
    assert list(warnings([1, 2, 3], [2.0, 3.0, 4.0], 2.0, step_of(RULES, 2.0))) == [1, 3]


def test_the_model_and_the_rules_see_the_same_windows() -> None:
    users = measure_users(5, 20, (), 0)
    assert all(
        len(user.windows.rows) == len(user.windows.features) == len(user.windows.rules)
        for user in users
        if user.windows.rows
    )


def test_the_joined_score_is_the_one_of_the_service() -> None:
    rows = [1, 2, 3]
    rules = [scored(rows, [0.0, TOGETHER.rule, 0.0], None)]
    model = [scored(rows, [10.0, -1.0, 99.0], None)]
    (joined,) = join_scores(rules, model, TOGETHER)
    assert joined.values == [10, TOGETHER.model, 99]


def test_the_levels_of_the_service_are_the_chosen_ones() -> None:
    summary = json.loads(Path("/results/activity-second-training.json").read_text())
    assert Levels(**summary["chosen"]["levels"]) == TOGETHER
    assert summary["chosen"]["model_sha256"] == MODEL_SHA256
    assert summary["alone"][RULES]["level"] == RULES_FIRST.rule


def seed_result(found: int, chance: int, false: int) -> Result:
    part = {"attacks": 80, "found": found, "by_chance": chance}
    return Result(Counts(1000, found, false), {"mass sharing": part})


def test_better_needs_more_attacks_in_most_seeds_and_the_same_precision() -> None:
    rules = [seed_result(10, 0, 10)] * 10
    assert compare(rules, [seed_result(11, 0, 11)] * 10)["both_together_are_better"]
    # Only chance, too few seeds, and too many false warnings.
    for both in (
        [seed_result(11, 1, 11)] * 10,
        [seed_result(20, 0, 20)] * 6 + rules[:4],
        [seed_result(11, 0, 12)] * 10,
    ):
        assert not compare(rules, both)["both_together_are_better"]
