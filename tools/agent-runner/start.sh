#!/bin/sh
# The runner's two halves: agent jobs (node), and beside them the
# interactive terminals NotesGraph opens on this device (terminal-serve.py),
# unless RUNNER_TERMINALS=0. The terminals are started again if they stop;
# the container lives and dies with the job runner.
if [ "${RUNNER_TERMINALS:-1}" != "0" ]; then
  (
    while :; do
      /opt/wf/bin/python /app/terminal-serve.py
      echo "terminal-serve: stopped ($?), starting again in 10s"
      sleep 10
    done
  ) &
fi
exec node /app/agent-runner.mjs
