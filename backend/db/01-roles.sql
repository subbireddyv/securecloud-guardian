-- Runs once, as the built-in administrator, when the database is first created.
\set ON_ERROR_STOP on
\set owner_password `cat /secrets/owner_password`
\set app_password `cat /secrets/app_password`

CREATE ROLE guardian_owner LOGIN PASSWORD :'owner_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE guardian_app LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE;

CREATE DATABASE guardian OWNER guardian_owner;
REVOKE ALL ON DATABASE guardian FROM PUBLIC;
GRANT CONNECT ON DATABASE guardian TO guardian_app;
