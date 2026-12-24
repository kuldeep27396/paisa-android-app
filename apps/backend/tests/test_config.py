"""Hosted PostgreSQL addresses come as postgres:// or postgresql://; the server moves them to the psycopg v3 driver."""
from app.config import Settings


def test_postgres_url_gets_the_psycopg_v3_driver():
    assert Settings(database_url="postgres://db.example.com/paisa").database_url == "postgresql+psycopg://db.example.com/paisa"
    assert Settings(database_url="postgresql://db.example.com/paisa").database_url == "postgresql+psycopg://db.example.com/paisa"


def test_other_databases_are_left_alone():
    assert Settings(database_url="sqlite:///./paisa.db").database_url == "sqlite:///./paisa.db"
    assert Settings(database_url="postgresql+psycopg://me@localhost/paisa").database_url == "postgresql+psycopg://me@localhost/paisa"
