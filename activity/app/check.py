"""Looks at every finished 10-minute window that was not checked yet."""

from uuid import UUID

import numpy as np
import psycopg

from app import database
from app.decide import is_new_warning
from app.features import ACTION_COLUMNS, BINS_NEEDED, BINS_PER_DAY, measure
from app.model import Model
from app.reasons import explain


def check_user(
    connection: psycopg.Connection, model: Model, user: UUID, first: int, end: int
) -> int:
    start = first - BINS_NEEDED
    matrix = database.read_activity(connection, user, start, end)
    last = database.last_warning(connection, user)
    saved = 0
    for row in np.flatnonzero(matrix[:, :ACTION_COLUMNS].any(axis=1)):
        window = start + int(row)
        if window < first:
            continue
        measured = measure(matrix, int(row), start)
        if not measured.enough:
            continue
        score = float(model.scores(measured.features.reshape(1, -1))[0])
        if is_new_warning(score, model.level, window, last):
            database.save_warning(connection, user, window, score, explain(model, measured))
            last = (window, score)
            saved += 1
    return saved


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
