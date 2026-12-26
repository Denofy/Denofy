#!/bin/sh
# A database server for the tests, in Docker and only reachable from this machine: sh tests/server-for-tests.sh postgres:18
# Prints the TEST_DATABASE_URL for it. Remove it with: docker rm -f denofy-tests
set -eu
image=${1:-postgres:18}
case $image in
  postgres:*) docker run -d --name denofy-tests -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=test "$image" -c fsync=off >/dev/null; url=postgres://postgres:test@127.0.0.1:5432/postgres ;;
  mysql:* | mariadb:*) docker run -d --name denofy-tests -p 127.0.0.1:3306:3306 -e MYSQL_ROOT_PASSWORD=test -e MARIADB_ROOT_PASSWORD=test "$image" >/dev/null; url=mysql://root:test@127.0.0.1:3306/mysql ;;
  *) echo "Which one? For example postgres:18, mysql:8.4 or mariadb:11.8"; exit 1 ;;
esac
# While it sets itself up, it only listens inside the container
i=0
until error=$(TRY=$url node --input-type=module -e 'import { connect } from "./src/db-driver.ts"; await (await connect(process.env.TRY)).close();' 2>&1); do
  i=$((i + 1)); [ "$i" -lt 60 ] || { docker logs denofy-tests; echo "$error"; exit 1; }
  sleep 1
done
echo "TEST_DATABASE_URL=$url"
