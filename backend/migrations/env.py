from alembic import context
from sqlalchemy import create_engine

from app.config import Settings

engine = create_engine(Settings().database_url("guardian_owner", "owner_password"))

with engine.connect() as connection:
    context.configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()
