"""The API on a database of its own, for the browser tests in client/e2e."""

import os
import sys

URL = "postgresql+psycopg://resilientlink:resilientlink@127.0.0.1:5433/resilientlink_e2e_test"
os.environ["DATABASE_URL"] = URL

import uvicorn  # noqa: E402

from tests.support import create_test_database  # noqa: E402

if __name__ == "__main__":
    if "--reset" in sys.argv:
        create_test_database(URL)
    uvicorn.run("app.main:app", host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
