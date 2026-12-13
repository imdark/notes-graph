"""Interactive terminals on the cloud runner.

`wf terminal serve` on a Mac lets NotesGraph open Claude Code there, live in
the app. This does the same for the cloud runner's device, so a session can
be opened in the cloud with every Mac off. It calls wf's own server loop
(workflow.deploy.terminal_serve.serve) directly: the wf command finds the
device in a registry and the token in a keychain, and the runner has
neither, only its environment.

Reads what the runner reads: RUNNER_NG_URL, RUNNER_NG_TOKEN,
RUNNER_WORKSPACES, RUNNER_DEVICE_KEY (default `cloud`) and RUNNER_REPO.
RUNNER_TERMINAL_SHELL=1 also serves a plain shell.

A session starts in a clone of RUNNER_REPO under /work/terminal, made on
first start and never pulled or reset here: it is the working copy of
whoever opens sessions, and what they leave in it stays.
"""

import asyncio
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Optional


def log(line: str) -> None:
    print(f"terminal-serve: {line}", flush=True)


def folder(work_root: Path, repo: Optional[str]) -> Path:
    """Where sessions start: the clone of `repo`, else a plain folder."""
    root = work_root / "terminal"
    root.mkdir(parents=True, exist_ok=True)
    if not repo:
        return root
    name = repo.rstrip("/").rsplit("/", 1)[-1].removesuffix(".git") or "repo"
    clone = root / name
    if (clone / ".git").exists():
        return clone
    log(f"cloning {repo} into {clone}")
    done = subprocess.run(["git", "clone", "--quiet", repo, str(clone)],
                          capture_output=True, text=True)
    if done.returncode != 0:
        log(f"could not clone it ({done.stderr.strip()[-300:]}); sessions start in {root}")
        return root
    return clone


def claude_command(home: Path, url: str, workspace: str, token: str) -> str:
    """Claude Code with the workspace's NotesGraph tools.

    The config holds the token, so it is written owner-only. It is given as
    the device's own command for the harness, which wf runs as written: wf's
    own launch also looks for a Claude account and a capture proxy, and a
    runner has neither.
    """
    directory = home / ".wf" / "terminal"
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = directory / f"mcp-{workspace}.json"
    config = {"mcpServers": {"notesgraph": {
        "type": "http",
        "url": f"{url}/api/workspaces/{workspace}/mcp",
        "headers": {"Authorization": f"Bearer {token}"},
    }}}
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(config, f)
    return f"claude --mcp-config {shlex.quote(str(path))}"


async def main() -> int:
    from workflow.deploy.terminal_serve import serve

    env = os.environ
    url = (env.get("RUNNER_NG_URL") or "").rstrip("/")
    token = env.get("RUNNER_NG_TOKEN") or ""
    workspaces = [w.strip() for w in (env.get("RUNNER_WORKSPACES") or "").split(",") if w.strip()]
    if not (url and token and workspaces):
        log("RUNNER_NG_URL, RUNNER_NG_TOKEN and RUNNER_WORKSPACES are required")
        return 2
    device = (env.get("RUNNER_DEVICE_KEY") or "").strip() or "cloud"
    home = Path(env.get("HOME") or "/work/home")
    cwd = folder(Path(env.get("RUNNER_WORK_ROOT") or "/work"), (env.get("RUNNER_REPO") or "").strip() or None)
    allow_shell = env.get("RUNNER_TERMINAL_SHELL") == "1"

    def said(workspace: str):
        def on_event(kind, detail=None):
            if kind == "attached":
                log(f"serving terminals for {device} in {workspace}, starting in {cwd}")
            elif kind == "spawn":
                log(f"{detail.get('harness')} {str(detail.get('id'))[:8]} in {workspace}")
        return on_event

    await asyncio.gather(*(
        serve(url, token, workspace, device, cwd=str(cwd),
              overrides={"claude": claude_command(home, url, workspace, token)},
              allow_shell=allow_shell, on_event=said(workspace))
        for workspace in workspaces))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
