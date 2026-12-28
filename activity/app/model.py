"""The model file and the score. A file with another hash is never opened."""

import hashlib
import io
from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest

from app.features import FEATURES, Matrix
from app.model_hash import MODEL_SHA256

MODEL_FILE = Path(__file__).parent.parent / "model" / "activity.joblib"


class WrongModelError(Exception):
    pass


@dataclass(frozen=True)
class Model:
    forest: IsolationForest
    # The forest's own values that become the scores 0 and 100.
    low: float
    high: float
    # Scores from this one on are warnings. It was chosen on simulated users.
    level: int
    features: tuple[str, ...] = FEATURES

    def scores(self, features: Matrix) -> Matrix:
        raw = -self.forest.score_samples(features)
        scores: Matrix = np.clip(np.floor(100 * (raw - self.low) / (self.high - self.low)), 0, 100)
        return scores


def load_model(path: Path = MODEL_FILE, sha256: str = MODEL_SHA256) -> Model:
    """Loading runs code from the file, so the hash of the same bytes is checked first."""
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != sha256:
        raise WrongModelError("The model file does not have the expected hash")
    model = joblib.load(io.BytesIO(content))
    if not isinstance(model, Model) or model.features != FEATURES:
        raise WrongModelError("The model file does not fit this version of the service")
    return model
