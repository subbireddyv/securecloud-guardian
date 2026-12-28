"""The second final test. It was run once, after the model, the levels and the meaning of
"better" were fixed. See docs/activity-second-test.md.

    python -m evaluation.final <training summary> <results file>

If the results file exists, nothing is overwritten. The test then runs again and says if the
numbers are the same.
"""

import json
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any

from app.decide import TOGETHER as TOGETHER_LEVELS
from app.decide import Levels
from app.model import load_model
from app.model_hash import MODEL_SHA256
from evaluation.first_model import load_first_model
from evaluation.measure import (
    DETECTORS,
    OLD_MODEL,
    RULES,
    TOGETHER,
    Result,
    join_scores,
    judge,
    measure_users,
    score_model,
    score_rules,
    step_of,
)
from evaluation.simulator import ATTACKS, HELD_BACK_ATTACKS, TESTED_DAYS

SEEDS = range(2001, 2011)
USERS = 560
EACH_ATTACK = 8


def _precision(true: float, false: float) -> float | None:
    return true / (true + false) if true + false else None


def _rounded(value: float | None) -> float | None:
    return None if value is None else round(value, 4)


def _range(values: list[float | None]) -> dict[str, float | None]:
    known = [value for value in values if value is not None]
    return {
        "lowest": _rounded(min(known, default=None)),
        "highest": _rounded(max(known, default=None)),
    }


def summarize(results: list[Result]) -> dict[str, Any]:
    days = sum(result.counts.user_days for result in results)
    true = sum(result.counts.true_warnings for result in results)
    false = sum(result.counts.false_warnings for result in results)
    attacks = {}
    for name in ATTACKS:
        parts = [result.attacks[name] for result in results]
        total, found, chance = (
            sum(part[key] for part in parts) for key in ("attacks", "found", "by_chance")
        )
        attacks[name] = {
            "attacks": total,
            "found": found,
            "recall": _rounded(found / total),
            **_range([part["found"] / part["attacks"] for part in parts]),
            "warned_without_the_attack": chance,
        }
    return {
        "true_warnings": true,
        "false_warnings": false,
        "precision": _rounded(_precision(true, false)),
        "precision_range": _range(
            [_precision(r.counts.true_warnings, r.counts.false_warnings) for r in results]
        ),
        # The same detector, if only one tenth of the attacks happened.
        "precision_if_attacks_were_ten_times_rarer": _rounded(_precision(true / 10, false)),
        "false_warnings_per_100_users_per_day": _rounded(100 * false / days),
        "false_warnings_range": _range([r.counts.false_rate for r in results]),
        "attacks": attacks,
    }


def _beyond_chance(result: Result) -> int:
    return sum(part["found"] - part["by_chance"] for part in result.attacks.values())


def compare(rules: list[Result], both: list[Result]) -> dict[str, Any]:
    """What "better" means was written down before the test."""

    def precision(results: list[Result]) -> float:
        true = sum(result.counts.true_warnings for result in results)
        return _precision(true, sum(r.counts.false_warnings for r in results)) or 0

    found = {RULES: [_beyond_chance(r) for r in rules], TOGETHER: [_beyond_chance(r) for r in both]}
    seeds = sum(b > a for a, b in zip(found[RULES], found[TOGETHER], strict=True))
    checks = {
        "finds_more_beyond_chance": sum(found[TOGETHER]) > sum(found[RULES]),
        "in_at_least_7_of_10_seeds": seeds >= 7,
        "precision_is_not_lower": precision(both) >= precision(rules),
    }
    return {
        "found_beyond_chance": {name: sum(values) for name, values in found.items()},
        "seeds_in_which_both_together_found_more": seeds,
        **checks,
        "both_together_are_better": all(checks.values()),
    }


def run(summary: dict[str, Any]) -> dict[str, Any]:
    model, old_model = load_model(), load_first_model()
    levels = Levels(**summary["chosen"]["levels"])
    if summary["chosen"]["model_sha256"] != MODEL_SHA256 or levels != TOGETHER_LEVELS:
        raise ValueError("The training summary belongs to another model")
    alone = {name: summary["alone"][name]["level"] for name in (RULES, OLD_MODEL)}
    results: dict[str, list[Result]] = {name: [] for name in DETECTORS}
    user_days = attacked = 0
    for seed in SEEDS:
        users = measure_users(seed, USERS, tuple(ATTACKS), EACH_ATTACK)
        user_days += sum(user.days for user in users)
        attacked += sum(user.attack is not None for user in users)
        both = join_scores(
            score_rules(users, with_week=levels.week_rule), score_model(users, model), levels
        )
        for name, scored, level in (
            (RULES, score_rules(users), alone[RULES]),
            (OLD_MODEL, score_model(users, old_model), alone[OLD_MODEL]),
            (TOGETHER, both, levels.model),
        ):
            results[name].append(judge(scored, level, step_of(name, level)))
    return {
        "note": "Tested on simulated activity. No real user is in these numbers.",
        "model_sha256": MODEL_SHA256,
        "levels": {**alone, TOGETHER: asdict(levels)},
        "seeds": list(SEEDS),
        "users_per_seed": USERS,
        "tested_days": TESTED_DAYS,
        "user_days": user_days,
        "attacked_users": attacked,
        "attacks_per_100_users_per_day": _rounded(100 * attacked / user_days),
        "held_back_attacks": list(HELD_BACK_ATTACKS),
        "detectors": {name: summarize(results[name]) for name in DETECTORS},
        "comparison": compare(results[RULES], results[TOGETHER]),
    }


def main(summary_file: Path, results_file: Path) -> int:
    results = run(json.loads(summary_file.read_text(encoding="utf-8")))
    if results_file.exists():
        same = json.loads(results_file.read_text(encoding="utf-8")) == results
        print("The same numbers as saved." if same else "DIFFERENT from the saved numbers.")
        return 0 if same else 1
    results_file.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))
