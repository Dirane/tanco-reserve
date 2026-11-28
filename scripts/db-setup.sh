#!/usr/bin/env bash
# Creates the local roles and databases. Needs a superuser connection (PGSUPERUSER, default: current OS user).
# Usage: pnpm db:setup            (dev database "tanco")
#        DB_NAME=tanco_test pnpm db:setup
set -euo pipefail
SU="${PGSUPERUSER:-$USER}"
DB="${DB_NAME:-tanco}"
psql -v ON_ERROR_STOP=1 -U "$SU" -d postgres <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tanco') THEN CREATE ROLE tanco LOGIN PASSWORD 'tanco' CREATEDB; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tanco_app') THEN CREATE ROLE tanco_app LOGIN PASSWORD 'tanco_app'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tanco_worker') THEN CREATE ROLE tanco_worker LOGIN PASSWORD 'tanco_worker' BYPASSRLS; END IF;
END \$\$;
SQL
if ! psql -U "$SU" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
  createdb -U "$SU" -O tanco "$DB"
fi
psql -U "$SU" -d "$DB" -c "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS citext;" >/dev/null
echo "Database $DB ready (owner tanco, runtime roles tanco_app / tanco_worker)."
