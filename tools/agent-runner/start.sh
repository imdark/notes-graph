#!/bin/sh
# The runner's two halves: agent jobs (node), and beside them the
# interactive terminals NotesGraph opens on this device (terminal-serve.py),
# unless RUNNER_TERMINALS=0. The terminals are started again if they stop;
# the container lives and dies with the job runner.
#
# RUNNER_ISOLATE=1 gives agent runs a user of their own, `agent`, which can't
# read the runner's environment and which the firewall lets reach nothing but
# the credential proxy. That takes a container started as root with NET_ADMIN;
# both are given up here before anything else starts. If a step fails, so does
# the start: a run is never quietly left open. See scripts/prod/agent-runner.md.
set -eu

work="${RUNNER_WORK_ROOT:-/work}"
port="${RUNNER_CREDENTIAL_PROXY_PORT:-3128}"

refuse() {
  echo "start: RUNNER_ISOLATE=1 but $1" >&2
  exit 2
}

terminals() {
  if [ "${RUNNER_TERMINALS:-1}" = "0" ]; then return; fi
  (
    while :; do
      code=0
      "$@" /opt/wf/bin/python /app/terminal-serve.py || code=$?
      echo "terminal-serve: stopped ($code), starting again in 10s"
      sleep 10
    done
  ) &
}

owner() { stat -c %U "$1"; }

# Hands a tree to a user, its top folder last, so one cut short is done again.
# A suspended run's state stays the runner's: it trusts nobody else's.
hand_over() {
  find "$1" -depth ! -path "$work/jobs/*/suspended.json" -exec chown -h "$2" {} +
}

# The agent's home starts with what runs so far left in the runner's: wf's
# tickets, and the conversations suspended runs go on in.
agent_home() {
  if [ -e "$work/agent/.ready" ]; then return; fi
  mkdir -p "$work/agent/.claude"
  if [ -d "$HOME/.wf" ]; then
    cp -a "$HOME/.wf" "$work/agent/"
    # The terminals' MCP config, with the runner's token in it.
    rm -rf "$work/agent/.wf/terminal"
  fi
  if [ -d "$HOME/.claude/projects" ]; then
    cp -a "$HOME/.claude/projects" "$work/agent/.claude/"
  fi
  hand_over "$work/agent" agent:agent
  chmod 0700 "$work/agent"
  touch "$work/agent/.ready"
}

folders() {
  mkdir -p "$work/jobs" "$work/cache" "$HOME" "$work/terminal"
  chown node:node "$work" "$work/jobs" "$HOME" "$work/terminal"
  chmod 0755 "$work" "$work/jobs"
  chmod 0700 "$HOME" "$work/terminal"
  if [ "$(owner "$work/cache")" != agent ]; then
    hand_over "$work/cache" agent:agent
  fi
  for job in "$work"/jobs/*/; do
    job="${job%/}"
    if [ ! -d "$job" ] || [ "$(owner "$job")" = agent ]; then continue; fi
    hand_over "$job" agent:node
    chmod 0770 "$job"
  done
  agent_home
}

firewall() {
  iptables -N AGENT_RUN 2>/dev/null || iptables -F AGENT_RUN
  iptables -A AGENT_RUN -d 127.0.0.1 -p tcp --dport "$port" -j ACCEPT
  iptables -A AGENT_RUN -j REJECT
  iptables -C OUTPUT -m owner --uid-owner agent -j AGENT_RUN 2>/dev/null ||
    iptables -I OUTPUT -m owner --uid-owner agent -j AGENT_RUN
  if [ -e /proc/net/if_inet6 ]; then
    ip6tables -C OUTPUT -m owner --uid-owner agent -j REJECT 2>/dev/null ||
      ip6tables -I OUTPUT -m owner --uid-owner agent -j REJECT
  fi
}

if [ "${RUNNER_ISOLATE:-0}" = "1" ]; then
  [ "$(id -u)" = 0 ] || refuse 'the container does not start as root (compose: user: root)'
  [ -n "${RUNNER_CREDENTIAL_PROXY:-}" ] || refuse 'RUNNER_CREDENTIAL_PROXY names no policy file, so a run would have no way out at all'
  # Not `firewall || refuse`: inside a condition sh ignores set -e.
  (firewall) &
  wait $! || refuse 'the firewall rules could not be set (compose: cap_add: [NET_ADMIN]; the host kernel needs the iptables owner match)'
  folders
  terminals setpriv --reuid node --regid node --init-groups \
    --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs --
  # What the runner needs to start a run as `agent`, stop it, and hand it its
  # folder. A run gets none of it (agent-user.ts).
  caps=+setuid,+setgid,+kill,+chown
  exec setpriv --reuid node --regid node --init-groups \
    --bounding-set="-all,$caps" --inh-caps="-all,$caps" --ambient-caps="-all,$caps" \
    -- node /app/agent-runner.mjs
fi

if [ "$(id -u)" = 0 ]; then
  # Isolation turned off again, the container still root: give the folders
  # back and go on as `node`, as an image without isolation does.
  for dir in "$work" "$work/jobs" "$work"/jobs/*/ "$work/cache" "$HOME"; do
    dir="${dir%/}"
    if [ -d "$dir" ] && [ "$(owner "$dir")" != node ]; then
      if [ "$dir" = "$work" ]; then chown node:node "$dir"; else hand_over "$dir" node:node; fi
    fi
  done
  exec setpriv --reuid node --regid node --init-groups \
    --bounding-set=-all --inh-caps=-all --ambient-caps=-all -- "$0"
fi

terminals env
exec node /app/agent-runner.mjs
