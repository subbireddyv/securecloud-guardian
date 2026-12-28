-- Runs before every update of the tables, as the built-in administrator. A database that
-- was made before this role existed gets it here. Repeating it changes nothing.
\set ON_ERROR_STOP on
\set activity_password `cat /secrets/activity_password`

SELECT 'CREATE ROLE guardian_activity LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'guardian_activity') \gexec
ALTER ROLE guardian_activity PASSWORD :'activity_password' CONNECTION LIMIT 5;
GRANT CONNECT ON DATABASE guardian TO guardian_activity;
