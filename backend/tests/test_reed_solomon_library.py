"""Confirms that the chosen Reed-Solomon library works on this Python version."""

import os
from itertools import combinations

import pytest
from pyeclib.ec_iface import ECDriver

DATA = os.urandom(100_003)


@pytest.fixture(scope="module")
def driver() -> ECDriver:
    return ECDriver(k=3, m=2, ec_type="liberasurecode_rs_vand")


@pytest.mark.parametrize("kept", list(combinations(range(5), 3)))
def test_any_three_pieces_rebuild_the_data(driver: ECDriver, kept: tuple[int, ...]) -> None:
    pieces = driver.encode(DATA)
    assert len(pieces) == 5
    assert driver.decode([pieces[i] for i in kept]) == DATA


def test_two_pieces_are_not_enough(driver: ECDriver) -> None:
    with pytest.raises(Exception, match="(?i)fragment"):
        driver.decode(driver.encode(DATA)[:2])
