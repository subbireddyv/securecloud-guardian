"""Looks at every finished 10-minute window that was not checked yet."""

from uuid import UUID

import numpy as np
import psycopg

from app import database
from app.decide import LEVELS, QUIET_BINS, is_new_warning, judge, together
from app.features import ACTION_COLUMNS, BINS_NEEDED, BINS_PER_DAY, MODEL_FEATURES, measure
from app.model import Model
from app.reasons import explain
from app.rules import check_rules


def check_user(
    connection: psycopg.Connection, model: Model, user: UUID, first: int, end: int
) -> int:
    """Returns how many warnings are new or were raised."""
    start = first - BINS_NEEDED
    matrix = database.read_activity(connection, user, start, end)
    last = database.last_warning(connection, user)
    changed = 0
    for row in np.flatnonzero(matrix[:, :ACTION_COLUMNS].any(axis=1)):
        window = start + int(row)
        if window < first:
            continue
        measured = measure(matrix, int(row), start)
        rule = check_rules(measured, LEVELS.week_rule)
        features = measured.features[: len(MODEL_FEATURES)].reshape(1, -1)
        # The rules need no history. The model does.
        model_score = float(model.scores(features)[0]) if measured.enough else None
        found = judge(rule.factor, model_score, LEVELS)
        if found.found_by is None:
            continue
        height = (last.window, last.score) if last else None
        same_event = (
            last is not None
            and window - last.window < QUIET_BINS
            and database.is_still_open(connection, last)
        )
        if is_new_warning(found.score, LEVELS.model, window, height):
            reason = explain(model, measured, found.found_by, rule, LEVELS.rule)
            if last and same_event:
                by = together(last.found_by, found.found_by)
                last = database.raise_warning(connection, last, window, found.score, by, reason)
            else:
                last = database.save_warning(
                    connection, user, window, found.score, found.found_by, reason
                )
            changed += 1
        elif last and same_event and together(last.found_by, found.found_by) != last.found_by:
            last = database.mark_both(connection, last)
    return changed


def check_new_activity(connection: psycopg.Connection, model: Model) -> int:
    """Everything is saved together, so a crash neither loses nor repeats a warning."""
    with connection.transaction():
        progress = database.lock_progress(connection)
        # After a long stop, older windows are left out. The page shows when the last check was.
        first = max(progress.checked, progress.finished - BINS_PER_DAY)
        saved = 0
        if first < progress.finished:
            for user in database.active_users(connection, first, progress.finished):
                saved += check_user(connection, model, user, first, progress.finished)
        database.save_progress(connection, max(progress.checked, progress.finished))
    return saved
