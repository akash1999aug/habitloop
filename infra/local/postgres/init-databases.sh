#!/bin/sh
# Database-per-service bootstrap for local docker compose (mirrors what the db-bootstrap task does on RDS).
# Each Postgres-backed microservice gets its own database and a least-privilege login role that owns it.
# Roles are NOSUPERUSER / NOBYPASSRLS so Postgres Row-Level Security policies are always enforced.
set -eu

create_db() {
  db="$1"; role="$2"; password="$3"
  echo "creating role ${role} and database ${db}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-EOSQL
    DO \$\$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}';
      END IF;
    END
    \$\$;
    SELECT 'CREATE DATABASE ${db} OWNER ${role} ENCODING ''UTF8'' TEMPLATE template0'
     WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${db}')\gexec
    REVOKE ALL ON DATABASE ${db} FROM PUBLIC;
    GRANT CONNECT, TEMPORARY ON DATABASE ${db} TO ${role};
EOSQL
}

create_db user_db        user_svc        "${USER_DB_PASSWORD:-user_svc_local_pw}"
create_db activity_db    activity_svc    "${ACTIVITY_DB_PASSWORD:-activity_svc_local_pw}"
create_db challenge_db   challenge_svc   "${CHALLENGE_DB_PASSWORD:-challenge_svc_local_pw}"
create_db integration_db integration_svc "${INTEGRATION_DB_PASSWORD:-integration_svc_local_pw}"
