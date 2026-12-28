"""Trains the model and chooses the warning levels, on simulated users only.

    python -m evaluation.train <folder for the model> <file for the summary>

It never makes one of the attacks that are held back for the final test.
"""

import hashlib
import json
import sys
from dataclasses import asdict
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest

from app.model import Model
from evaluation.measure import (
    COUNTS,
    DETECTORS,
    MODEL,
    MOST_FALSE_PER_100_USERS_PER_DAY,
    NIGHT,
    choose_level,
    judge,
    measure_users,
    score,
)
from evaluation.simulator import KNOWN_ATTACKS

# Different seeds, so no user is in two of the steps.
TRAINING_SEED, LEVEL_SEED, CHECK_SEED = 1, 2, 3
USERS = 1000
CHECKED_PER_ATTACK = 50
# For each tree. This and the 6 in app/features.py were the best of 12 variants on the check users.
SAMPLES = 4096
FACTORS = [round(0.05 * step, 2) for step in range(1, 401)]


def train() -> Model:
    users = measure_users(TRAINING_SEED, USERS, (), 0)
    rows = np.vstack(
        [user.windows.features[user.windows.enough] for user in users if user.windows.rows]
    )
    forest = IsolationForest(n_estimators=200, max_samples=SAMPLES, random_state=0).fit(rows)
    normal = float(np.median(-forest.score_samples(rows)))
    # As unusual as the training users ever were, in everything at once.
    extreme = float(-forest.score_samples(rows.max(axis=0, keepdims=True))[0])
    return Model(forest, normal, extreme, level=100)


def main(model_folder: Path, summary_file: Path) -> None:
    model = train()
    quiet_users = measure_users(LEVEL_SEED, USERS, (), 0)
    quiet = {name: score(quiet_users, name, model) for name in DETECTORS}
    choices = {MODEL: [float(n) for n in range(1, 101)], COUNTS: FACTORS, NIGHT: FACTORS}
    levels = {name: choose_level(quiet[name], name, choices[name]) for name in DETECTORS}
    model = Model(model.forest, model.low, model.high, int(levels[MODEL]))
    check_users = measure_users(CHECK_SEED, USERS, KNOWN_ATTACKS, CHECKED_PER_ATTACK)

    path = model_folder / "activity.joblib"
    joblib.dump(model, path, compress=3)
    sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
    summary = {
        "note": "Simulated activity. Not the final test. The held back attacks are not in here.",
        "seeds": {"training": TRAINING_SEED, "level": LEVEL_SEED, "check": CHECK_SEED},
        "users_in_each_step": USERS,
        "most_false_warnings_per_100_users_per_day": MOST_FALSE_PER_100_USERS_PER_DAY,
        "levels": levels,
        "model_sha256": sha256,
        "false_rate_when_choosing": {
            name: round(judge(quiet[name], name, levels[name]).counts.false_rate, 3)
            for name in DETECTORS
        },
        "check": {
            name: asdict(judge(score(check_users, name, model), name, levels[name]))
            for name in DETECTORS
        },
    }
    summary_file.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))
    print(f"Put this hash into app/model_hash.py: {sha256}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
