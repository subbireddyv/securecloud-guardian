import logging
import sys
import time

import psycopg

from app.check import check_new_activity
from app.database import connect
from app.decide import LEVELS
from app.healthcheck import ALIVE_FILE
from app.model import WrongModelError, load_model

logger = logging.getLogger("activity")

SECONDS_BETWEEN_CHECKS = 60


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    try:
        model = load_model()
    except (OSError, WrongModelError) as error:
        logger.error("The model was not loaded: %s", error)
        return 1
    logger.info("Model loaded, warnings start at score %d", LEVELS.model)
    while True:
        try:
            with connect() as connection:
                saved = check_new_activity(connection, model)
            ALIVE_FILE.touch()
            if saved:
                logger.info("New warnings: %d", saved)
        except psycopg.Error as error:
            # The next round tries again. Only the type is logged, never the details.
            logger.warning("Check failed: error=%s", type(error).__name__)
        time.sleep(SECONDS_BETWEEN_CHECKS)


if __name__ == "__main__":
    sys.exit(main())
