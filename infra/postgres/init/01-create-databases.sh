#!/bin/sh
# Postgres official image runs every file in /docker-entrypoint-initdb.d on FIRST boot
# (i.e. when the data volume is empty). One database per planned microservice keeps
# the "each service owns its own DB" invariant without spinning up multiple Postgres instances.
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    CREATE DATABASE foodrush_users;
    CREATE DATABASE foodrush_restaurants;
    CREATE DATABASE foodrush_orders;
    CREATE DATABASE foodrush_payments;
    CREATE DATABASE foodrush_notifications;
    CREATE DATABASE foodrush_delivery;
EOSQL
