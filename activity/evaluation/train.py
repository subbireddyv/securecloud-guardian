"""Trains the model, chooses the levels and compares the variants, on simulated users only.

    python -m evaluation.train <folder for the model> <file for the summary>

The plan is in docs/activity-second-test.md. The attacks that are held back for the final test are
never made here.
"""

import hashlib
import json
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest

from app.decide import CLEARLY_HIGHER, Levels
from app.features import FEATURES
from app.model import Model
from evaluation.first_model import load_first_model
from evaluation.measure import (
    FACTORS,
    MOST_FALSE_PER_100_USERS_PER_DAY,
    OLD_MODEL,
    RULES,
    SCORES,
    TOGETHER,
    MeasuredUser,
    Result,
    choose_level,
    choose_levels_together,
    join_scores,
    judge,
    measure_users,
    score_model,
    score_rules,
    step_of,
)
from evaluation.simulator import KNOWN_ATTACKS

# Different seeds, so no user is in two of the steps. The first test used 1, 2 and 3.
TRAINING_SEED, LEVEL_SEED, CHECK_SEED = 11, 12, 13
USERS, LEVEL_USERS = 1000, 4000
CHECKED_PER_ATTACK = 50
# For each tree, as in the first test.
SAMPLES = 4096
SHARES_OF_THE_RULES = (0.25, 0.5, 0.75)


@dataclass(frozen=True)
class Variant:
    # The measurement for 7 days is a rule if it is not part of the model.
    week_in_model: bool
    share_of_the_rules: float


def train(users: list[MeasuredUser], features: tuple[str, ...]) -> Model:
    rows = np.vstack(
        [user.windows.features[user.windows.enough] for user in users if user.windows.rows]
    )[:, : len(features)]
    forest = IsolationForest(n_estimators=200, max_samples=SAMPLES, random_state=0).fit(rows)
    normal = float(np.median(-forest.score_samples(rows)))
    # As unusual as the training users ever were, in everything at once.
    extreme = float(-forest.score_samples(rows.max(axis=0, keepdims=True))[0])
    return Model(forest, normal, extreme, features)


def beyond_chance(result: Result) -> int:
    return sum(part["found"] - part["by_chance"] for part in result.attacks.values())


def main(model_folder: Path, summary_file: Path) -> None:
    training = measure_users(TRAINING_SEED, USERS, (), 0)
    quiet = measure_users(LEVEL_SEED, LEVEL_USERS, (), 0)
    check = measure_users(CHECK_SEED, USERS, KNOWN_ATTACKS, CHECKED_PER_ATTACK)

    tried: list[tuple[Variant, Levels, Result, Result, Model]] = []
    for week_in_model in (True, False):
        model = train(training, FEATURES if week_in_model else FEATURES[:-1])
        rules = [score_rules(users, with_week=not week_in_model) for users in (quiet, check)]
        scores = [score_model(users, model) for users in (quiet, check)]
        for share in SHARES_OF_THE_RULES:
            levels = choose_levels_together(rules[0], scores[0], share, not week_in_model)
            when_choosing, checked = (
                judge(join_scores(rule, score, levels), levels.model, CLEARLY_HIGHER)
                for rule, score in zip(rules, scores, strict=True)
            )
            tried.append((Variant(week_in_model, share), levels, when_choosing, checked, model))
    # The first one, if two are equally good.
    variant, levels, when_choosing, checked, model = max(tried, key=lambda t: beyond_chance(t[3]))

    alone: dict[str, Any] = {}
    for name, choices, quiet_scores, check_scores in (
        (RULES, FACTORS, score_rules(quiet), score_rules(check)),
        (
            OLD_MODEL,
            [float(score) for score in SCORES],
            score_model(quiet, load_first_model()),
            score_model(check, load_first_model()),
        ),
    ):
        level = choose_level(quiet_scores, name, choices)
        alone[name] = {
            "level": level,
            "false_rate_when_choosing": round(
                judge(quiet_scores, level, step_of(name, level)).counts.false_rate, 3
            ),
            "check": asdict(judge(check_scores, level, step_of(name, level))),
        }

    path = model_folder / "activity.joblib"
    joblib.dump(model, path, compress=3)
    sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
    summary = {
        "note": "Simulated activity. Not the final test. The held back attacks are not in here.",
        "seeds": {"training": TRAINING_SEED, "level": LEVEL_SEED, "check": CHECK_SEED},
        "users": {"training": USERS, "level": LEVEL_USERS, "check": USERS},
        "most_false_warnings_per_100_users_per_day": MOST_FALSE_PER_100_USERS_PER_DAY,
        "variants": [
            {
                **asdict(tried_variant),
                "levels": asdict(tried_levels),
                "false_rate_when_choosing": round(chosen_on.counts.false_rate, 3),
                "found_beyond_chance": beyond_chance(result),
                "check": asdict(result),
            }
            for tried_variant, tried_levels, chosen_on, result, _ in tried
        ],
        "chosen": {
            **asdict(variant),
            "levels": asdict(levels),
            "model_sha256": sha256,
            "false_rate_when_choosing": round(when_choosing.counts.false_rate, 3),
            "found_beyond_chance": beyond_chance(checked),
        },
        "alone": alone,
        "detectors": [RULES, OLD_MODEL, TOGETHER],
    }
    summary_file.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8", newline="\n")
    for item in summary["variants"]:  # type: ignore[attr-defined]
        print({key: value for key, value in item.items() if key != "check"})
    print(json.dumps(summary["alone"], indent=2))
    print(f"Chosen: {variant}, {levels}")
    print(f"Put this hash into app/model_hash.py: {sha256}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
