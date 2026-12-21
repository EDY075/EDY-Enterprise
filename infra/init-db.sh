#!/bin/sh
set -eu
PGAPP_PASSWORD="$(cat /run/secrets/app_password)"
export PGAPP_PASSWORD
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv pass PGAPP_PASSWORD
CREATE ROLE edyapp LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'pass';
CREATE DATABASE edy OWNER edyapp ENCODING 'UTF8';
SQL
