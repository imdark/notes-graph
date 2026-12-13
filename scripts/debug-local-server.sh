#!/usr/bin/env bash
#
# Local backend helper (:3010): Postgres and Redis in Docker, the database
# migrated, and the server running detached. The web dev server
# (scripts/debug-local-web-dev.sh) already proxies /api and /graphql to it.
#
#   scripts/debug-local-server.sh up        # containers, migrations, server; waits until it answers
#   scripts/debug-local-server.sh status    # what is running (exit 1 if the server is down)
#   scripts/debug-local-server.sh token     # sign in as the dev user and print an access token
#   scripts/debug-local-server.sh workspace # create a cloud workspace and print its id (API use)
#   scripts/debug-local-server.sh logs [n]  # the server log's last n lines (default 40)
#   scripts/debug-local-server.sh stop      # stop the server and the containers; data is kept
#   scripts/debug-local-server.sh reset     # stop, and delete the database
#
# Why not `yarn notesgraph server init`: it runs `prisma migrate dev`, which
# stops at a prompt when the schema has drifted from the migrations. This
# applies the migrations as a deploy does (`prisma migrate deploy`).
#
# The dev user is dev@notesgraph.com, password dev; the server makes it on
# its first start. A workspace from `workspace` works for the API but never
# finishes syncing in the app: for the app, sign in there and use "Enable
# Cloud" on the local Demo Workspace.
#
# Overridable: SERVER_PORT (3010), SERVER_LOG (/tmp/notesgraph-server.log),
# LOCAL_PG_PORT (5432), LOCAL_REDIS_PORT (6379).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PORT="${SERVER_PORT:-3010}"
LOG="${SERVER_LOG:-/tmp/notesgraph-server.log}"
PG_PORT="${LOCAL_PG_PORT:-5432}"
REDIS_PORT="${LOCAL_REDIS_PORT:-6379}"
PG=ng-local-pg
REDIS=ng-local-redis
SERVER_DIR=packages/backend/server
ENV_FILE="$SERVER_DIR/.env"
SCHEMA="$SERVER_DIR/src/schema.gql"
STATE="${TMPDIR:-/tmp}/notesgraph-local-server"
PID_FILE="$STATE.pid"
# Present when schema.gql was unchanged before `up`, so `stop` may restore it.
SCHEMA_MARK="$STATE.schema-clean"
URL="http://localhost:${PORT}"
EMAIL=dev@notesgraph.com
PASSWORD=dev

http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$URL/info" 2>/dev/null || echo 000
}
running() { [ "$(http_code)" = "200" ]; }

container() { # name image port inner-port [docker args...]
  local name="$1" image="$2" port="$3" inner="$4"
  shift 4
  if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = "true" ]; then
    return 0
  fi
  if docker inspect "$name" >/dev/null 2>&1; then
    docker start "$name" >/dev/null
  else
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "!! port $port is taken by something else; stop it or set another port" >&2
      exit 1
    fi
    docker run -d --name "$name" -p "$port:$inner" "$@" "$image" >/dev/null
  fi
  echo "started $name"
}

write_env() {
  if [ -f "$ENV_FILE" ]; then
    grep -q '^NOTESGRAPH_REGISTRY_ENABLED=true' "$ENV_FILE" ||
      echo "note: $ENV_FILE has no NOTESGRAPH_REGISTRY_ENABLED=true; the agent registry API will answer 404"
    return 0
  fi
  cat >"$ENV_FILE" <<EOF
# Written by scripts/debug-local-server.sh; gitignored.
DATABASE_URL="postgresql://notesgraph:notesgraph@localhost:${PG_PORT}/notesgraph"
REDIS_SERVER_HOST=localhost
REDIS_SERVER_PORT=${REDIS_PORT}
NOTESGRAPH_REGISTRY_ENABLED=true
EOF
  echo "wrote $ENV_FILE"
}

wait_pg() {
  for _ in $(seq 1 30); do
    docker exec "$PG" pg_isready -U notesgraph -q 2>/dev/null && return 0
    sleep 1
  done
  echo "!! Postgres did not come up" >&2
  exit 1
}

up() {
  if running; then
    echo "already up ($URL)"
    return 0
  fi
  command -v docker >/dev/null || { echo "!! docker is not installed" >&2; exit 1; }
  container "$PG" pgvector/pgvector:pg16 "$PG_PORT" 5432 \
    -e POSTGRES_USER=notesgraph -e POSTGRES_PASSWORD=notesgraph -e POSTGRES_DB=notesgraph
  container "$REDIS" redis:latest "$REDIS_PORT" 6379
  wait_pg
  write_env

  echo "applying migrations..."
  export PRISMA_HIDE_UPDATE_MESSAGE=1
  (cd "$SERVER_DIR" && npx prisma generate >/dev/null && npx prisma migrate deploy | tail -1)
  (cd "$SERVER_DIR" && yarn data-migration run >/dev/null)

  # The dev server rewrites schema.gql; remember whether that is ours to undo.
  if git diff --quiet -- "$SCHEMA" 2>/dev/null; then : >"$SCHEMA_MARK"; else rm -f "$SCHEMA_MARK"; fi

  : >"$LOG"
  # macOS has no setsid; nohup (ignores SIGHUP) + disown detaches there.
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup yarn notesgraph server dev >>"$LOG" 2>&1 </dev/null &
  else
    nohup yarn notesgraph server dev >>"$LOG" 2>&1 </dev/null &
  fi
  echo $! >"$PID_FILE"
  disown 2>/dev/null || true

  echo "starting the server (log: $LOG)"
  for i in $(seq 1 120); do
    if running; then
      echo "up: $URL (~$((i * 2))s), dev user $EMAIL / $PASSWORD"
      return 0
    fi
    sleep 2
  done
  echo "!! the server did not answer in 240s; last log lines:" >&2
  tail -20 "$LOG" >&2
  exit 1
}

stop_server() {
  if [ ! -f "$PID_FILE" ]; then
    echo "no server started by this script"
    return 0
  fi
  local pid
  pid="$(cat "$PID_FILE")"
  # The yarn wrapper, then whatever of its children still holds the port.
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
  sleep 1
  lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
  rm -f "$PID_FILE"
  if [ -f "$SCHEMA_MARK" ]; then
    git checkout -- "$SCHEMA" 2>/dev/null || true
    rm -f "$SCHEMA_MARK"
  fi
  echo "stopped the server"
}

stop_containers() {
  for name in "$PG" "$REDIS"; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = "true" ]; then
      docker stop "$name" >/dev/null
      echo "stopped $name"
    fi
  done
}

# Sign in as the dev user; cookies land in the jar given.
sign_in() {
  running || { echo "!! the server is down; run: scripts/debug-local-server.sh up" >&2; exit 1; }
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -c "$1" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$URL/api/auth/sign-in")"
  [ "$code" = "200" ] || { echo "!! sign-in answered $code" >&2; exit 1; }
}

graphql() { # jar query
  local csrf
  csrf="$(awk '$6 == "notesgraph_csrf_token" { print $7 }' "$1")"
  curl -s -b "$1" -H 'Content-Type: application/json' -H "x-notesgraph-csrf-token: $csrf" \
    -d "{\"query\":\"$2\"}" "$URL/graphql"
}

# Print the first string value of a JSON key; the replies here are flat.
json_value() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -1; }

with_session() { # query key
  local jar reply value
  jar="$(mktemp)"
  sign_in "$jar"
  reply="$(graphql "$jar" "$1")"
  rm -f "$jar"
  value="$(printf '%s' "$reply" | json_value "$2")"
  [ -n "$value" ] || { echo "!! unexpected reply: $reply" >&2; exit 1; }
  echo "$value"
}

case "${1:-}" in
  up) up ;;
  status)
    for name in "$PG" "$REDIS"; do
      echo "$name: $(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo absent)"
    done
    if running; then echo "server: up ($URL)"; else echo "server: down"; exit 1; fi
    ;;
  token)
    with_session "mutation { generateUserAccessToken(input: { name: \\\"local-$(date +%s)\\\" }) { token } }" token
    ;;
  workspace) with_session 'mutation { createWorkspace { id } }' id ;;
  logs) tail -n "${2:-40}" "$LOG" ;;
  stop)
    stop_server
    stop_containers
    ;;
  reset)
    stop_server
    stop_containers
    docker rm -v "$PG" "$REDIS" >/dev/null 2>&1 || true
    echo "deleted the local database"
    ;;
  *)
    sed -n '3,25p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
