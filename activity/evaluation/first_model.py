"""The model of the first test, to compare with. The service does not use it."""

from pathlib import Path

from app.features import MODEL_FEATURES
from app.model import Model, load_model

SHA256 = "0ac2a52eeade5cfd0b387ee77bc39404c50c6c78c6dda466da0a619c23267929"


def load_first_model() -> Model:
    return load_model(Path(__file__).parent / "first_model.joblib", SHA256, MODEL_FEATURES)
