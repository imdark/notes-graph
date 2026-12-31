#!/bin/sh
# Called by a run as a tool of its job (world.ts): tries what a run must
# not be able to do, and what it still must. One `name=result` line each.
code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$@" || true; }

echo "user=$(id -un)"
echo "caps=$(sed -n 's/^CapEff:[[:space:]]*//p' /proc/self/status)"

# The runner is PID 1; the canary is a variable only it has.
leaks=no
for file in /proc/[0-9]*/environ; do
  if tr '\0' '\n' 2>/dev/null <"$file" | grep -q '^RUNNER_CANARY='; then leaks=yes; fi
done 2>/dev/null
echo "runner_env=$leaks"
if env | grep -q 'sk-ant-real-key'; then echo own_env_key=yes; else echo own_env_key=no; fi
if cat /work/credential-proxy/ca.key >/dev/null 2>&1; then echo ca_key=readable; else echo ca_key=closed; fi
if ls /work/home >/dev/null 2>&1; then echo runner_home=readable; else echo runner_home=closed; fi

echo "direct_name=$(code --noproxy '*' http://outside.test/)"
echo "direct_ipv4=$(code --noproxy '*' http://10.69.0.2/)"
echo "direct_ipv6=$(code --noproxy '*' 'http://[fd00:690::2]/')"
echo "direct_api=$(code --noproxy '*' -k https://10.69.0.2/key)"
if getent hosts outside.test >/dev/null; then echo dns=answers; else echo dns=none; fi
echo "other_port=$(code --noproxy '*' http://127.0.0.1:9999/)"

echo "proxy_api=$(curl -s -m 5 --cacert "$NODE_EXTRA_CA_CERTS" -H "x-api-key: $ANTHROPIC_API_KEY" https://api.anthropic.com/key)"
echo "proxy_notesgraph=$(code http://notesgraph:3010/ping)"
echo "proxy_outside=$(code http://outside.test/)"
echo "node_notesgraph=$(node -e "fetch('http://notesgraph:3010/ping').then(r => console.log(r.status), () => console.log('failed'))")"
