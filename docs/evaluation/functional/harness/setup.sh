#!/usr/bin/env bash
# Prepare an isolated environment for the functional evaluation: a throwaway PostgreSQL cluster on
# 127.0.0.1:55439, an empty local trace store, the bridge revision under test, and a Python venv.
# Nothing here reads cloud credentials. Usage: setup.sh <scratch dir> [bridge revision]
set -euo pipefail
S=$(mkdir -p "$1" && cd "$1" && pwd)
REV=${2:-6954dfb}
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
export LC_ALL=C LANG=C
PGPORT=55439
SOCK=/tmp/pg-skywater-eval   # PostgreSQL socket paths must stay under 104 bytes

python3 -m venv "$S/venv"
"$S/venv/bin/pip" install -q pandas pg8000 python-dotenv

rm -rf "$S/bridge-latest" && mkdir -p "$S/bridge-latest"
git -C "$REPO/bridge" fetch -q origin
git -C "$REPO/bridge" archive "$REV" | tar -x -C "$S/bridge-latest"

mkdir -p "$S/store" "$S/results" "$SOCK"
: > "$S/empty.env"
if [ ! -d "$S/pgdata" ]; then initdb -D "$S/pgdata" -U postgres -A trust >/dev/null; fi
pg_ctl -D "$S/pgdata" -o "-p $PGPORT -k $SOCK -c listen_addresses=127.0.0.1" -l "$S/pg.log" start
createdb -h 127.0.0.1 -p $PGPORT -U postgres skywater_test 2>/dev/null || true

cat > "$S/test.env.sh" <<EOF
export ENV_FILE=$S/empty.env APP_ENV=test DB_CONNECTION_MODE=direct TRACE_STORE=local GCS_PREFIX=test/
export DATABASE_URL=postgresql://postgres@127.0.0.1:$PGPORT/skywater_test TRACE_OBJECT_DIR=$S/store
EOF
. "$S/test.env.sh"
(cd "$REPO/server" && npx tsx src/scripts/migrate.ts)
psql -h 127.0.0.1 -p $PGPORT -U postgres skywater_test -qc \
  "truncate pump, dispense, alarm_event, pump_status restart identity cascade" 2>/dev/null
rm -rf "$S/store"/* "$S/bridge-out"
echo "ready: source $S/test.env.sh"
