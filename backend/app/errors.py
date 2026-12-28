class ApiError(Exception):
    """An expected failure. The code is sent to the browser, so it holds no details."""

    def __init__(self, status_code: int, code: str) -> None:
        super().__init__(code)
        self.status_code = status_code
        self.code = code
