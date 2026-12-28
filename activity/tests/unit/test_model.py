import hashlib
import pickle
from pathlib import Path

import pytest

from app.decide import LEVELS, FoundBy
from app.features import Matrix, measure
from app.model import MODEL_FILE, Model, WrongModelError, load_model
from app.reasons import explain as explain_warning
from app.rules import check_rules
from tests.unit.helpers import NOW, add, user_with_a_past


@pytest.fixture(scope="module")
def model() -> Model:
    return load_model()


def explain(model: Model, matrix: Matrix, row: int, found_by: FoundBy = "model") -> str:
    measured = measure(matrix, row, 0)
    return explain_warning(model, measured, found_by, check_rules(measured, True), 2.05)


class Harmful:
    def __reduce__(self) -> tuple[object, tuple[Path]]:
        return Path.touch, (Path("/tmp/was-run"),)  # noqa: S108


def test_a_file_with_another_hash_is_not_even_opened(tmp_path: Path) -> None:
    path = tmp_path / "activity.joblib"
    path.write_bytes(pickle.dumps(Harmful()))
    with pytest.raises(WrongModelError, match="hash"):
        load_model(path)
    assert not Path("/tmp/was-run").exists()  # noqa: S108


def test_a_changed_model_file_is_refused(tmp_path: Path) -> None:
    content = bytearray(MODEL_FILE.read_bytes())
    content[-1] ^= 1
    path = tmp_path / "activity.joblib"
    path.write_bytes(content)
    with pytest.raises(WrongModelError, match="hash"):
        load_model(path)


def test_a_file_that_is_no_model_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "activity.joblib"
    path.write_bytes(pickle.dumps({"level": 1}))
    with pytest.raises(WrongModelError, match="does not fit"):
        load_model(path, hashlib.sha256(path.read_bytes()).hexdigest())


def test_usual_activity_is_quiet_and_a_mass_download_is_not(model: Model) -> None:
    usual, unusual = user_with_a_past(), user_with_a_past()
    add(usual, NOW, "download", 3, 1024**2)
    add(unusual, NOW, "download", 200, 1024**2)
    scores = (
        model.scores(measure(usual, NOW, 0).features[:-1].reshape(1, -1)).tolist()
        + model.scores(measure(unusual, NOW, 0).features[:-1].reshape(1, -1)).tolist()
    )
    assert scores[0] < LEVELS.model <= scores[1]
    assert all(0 <= score <= 100 for score in scores)


def test_the_reason_gives_the_true_numbers(model: Model) -> None:
    matrix = user_with_a_past()
    add(matrix, NOW, "share", 40)
    assert explain(model, matrix, NOW).startswith(
        ("40 shares in 10 minutes, none before", "40 shares in 24 hours, none before")
    )
    matrix = user_with_a_past()
    add(matrix, NOW, "download", 40, 100)
    text = explain(model, matrix, NOW)
    assert "40 downloads in " in text
    assert "usual is 3" in text


def test_the_reason_can_be_the_time_of_day(model: Model) -> None:
    matrix = user_with_a_past()
    night = NOW - 48
    add(matrix, night, "login", 1)
    text = explain(model, matrix, night)
    assert "ctive between 01:00 and 04:00 UTC, where none of earlier activity was" in text


def test_the_reason_never_names_something_that_did_not_happen(model: Model) -> None:
    matrix = user_with_a_past()
    for count in range(1, 12):
        add(matrix, NOW, "upload", count, 1000)
        text = explain(model, matrix, NOW)
        assert "upload" in text
        assert not text.startswith("0 ")
        assert "; 0 " not in text


def test_a_rule_names_its_limit_and_nothing_is_said_twice(model: Model) -> None:
    matrix = user_with_a_past()
    add(matrix, NOW, "download", 40, 100)
    rule = "40 downloads in 10 minutes, usual is 3, the rule warns from 31"
    assert explain(model, matrix, NOW, "rule") == rule
    both = explain(model, matrix, NOW, "both")
    assert both.startswith(rule)
    assert both.count("in 10 minutes") == 1
    assert len(both) <= 300
