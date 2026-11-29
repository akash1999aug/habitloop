#!/bin/sh
# db-bootstrap prelude - runs BEFORE infra/local/postgres/init-databases.sh inside the one-off ECS task.
#
# Why it exists: on Amazon RDS the master user is NOT a real superuser (it is only a member of
# rds_superuser). `CREATE DATABASE ... OWNER <role>` therefore fails with "must be able to SET ROLE"
# unless the master user is a member of that role. The prelude
#   1. creates every service role (or re-applies its password if it already exists), so rotating a
#      password in Secrets Manager and re-running the task is enough to roll the credential, and
#   2. grants membership of each role to the master user.
# The unchanged local init script then finds the roles already present and only creates the
# databases, revokes PUBLIC access and grants CONNECT.
#
# Connection settings come from the standard libpq variables set on the task (PGHOST, PGPORT,
# PGPASSWORD, PGSSLMODE) plus POSTGRES_USER (master user name).
set -eu

prepare_role() {
  role="$1"; password="$2"
  echo "preparing role ${role}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
    CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}';
  ELSE
    -- password only: a non-superuser master (RDS) may not even mention SUPERUSER / BYPASSRLS in ALTER ROLE,
    -- and the attributes were already set when the role was created
    ALTER ROLE ${role} PASSWORD '${password}';
  END IF;
END
\$\$;
GRANT ${role} TO CURRENT_USER;
EOSQL
}

prepare_role user_svc        "${USER_DB_PASSWORD:?USER_DB_PASSWORD is not set}"
prepare_role activity_svc    "${ACTIVITY_DB_PASSWORD:?ACTIVITY_DB_PASSWORD is not set}"
prepare_role challenge_svc   "${CHALLENGE_DB_PASSWORD:?CHALLENGE_DB_PASSWORD is not set}"
prepare_role integration_svc "${INTEGRATION_DB_PASSWORD:?INTEGRATION_DB_PASSWORD is not set}"

echo "prelude done - running init-databases.sh"
