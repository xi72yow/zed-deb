# zed-acp-pin

Pins the Claude ACP agent for Zed and updates it only to releases that are at least 7 days old, including their dependency tree. This aims to reduce the exposure to compromised releases, which tend to be caught within days. It is not a guarantee, and signatures and attestations only prove origin, not that the content is harmless.

The package contains no Anthropic code. The agent is downloaded from npm on each machine, under the terms of its publishers. Each user signs in with their own account.

## Flow

1. `zed-acp-pin-update.timer` runs daily at 09:00, catches up on missed runs and runs two minutes after login as well.
2. `zed-acp-pin-update --auto` resolves the newest stable release older than the minimum age.
3. The release is installed into a staging directory, inside a digest-pinned `node:22-slim` container and with `--ignore-scripts`. `npm install --before` applies the same cutoff to every transitive dependency.
4. `npm audit signatures` and a test of the permission title run against the staging directory.
5. Only then the copy in `~/.local/share/zed-acp-pin` is swapped, the old one moves to `zed-acp-pin.previous`.
6. `npm audit` checks the installed tree for high or critical advisories. The result goes to `$XDG_RUNTIME_DIR/zed-acp/pin-update.json` with version, time of the check and the advisories, for the panel indicator of `xiws`. The directory is a tmpfs, hence the run after login.
7. A desktop notification reports the update, the advisories or the failure. A failed update leaves the installed version in place.

A new version becomes active after restarting Zed. New threads may start with it earlier.

## Scope

The delay is the actual protection. The container only isolates the installation. At runtime `zed-acp-pin` starts the agent with the host node and the full rights of the user, so malicious code in a settled release would still run. `zed-acp-sandbox` (below) runs the same pinned agent in a container instead.

Security fixes are delayed by the minimum age as well. The daily audit surfaces known advisories earlier, installing the fix stays a manual decision:

```bash
zed-acp-pin-update 0.96.1                          # fixed release, dependencies as of its release
ZED_ACP_PIN_MIN_AGE_DAYS=0 zed-acp-pin-update latest  # newest release and newest dependencies
```

The image digest is the `node` stage of `acp-deb/sandbox/Containerfile`, is updated by Dependabot and is written into the script at package build time.

## Setup

```bash
sudo apt install zed-acp-pin
zed-acp-pin-update latest
systemctl --user daemon-reload
systemctl --user start zed-acp-pin-update.timer
```

The node runtime has to be version 22 or newer. Debian 13 ships an older one, so `nodejs-24` from a separate repository is needed there.

In `~/.config/zed/settings.json`:

```json
"agent_servers": {
  "zed-acp-pin": {
    "type": "custom",
    "command": "zed-acp-pin",
    "default_config_options": { "model": "opus[1m]" }
  }
}
```

The registry entry `claude-acp` resolves the newest release through npx on every start, without a minimum age, and should be removed for the pin to be effective.

## Usage

```bash
zed-acp-pin-update            # shows the installed version
zed-acp-pin-update latest     # newest stable release past the minimum age
zed-acp-pin-update 0.95.0     # exactly this version, bypasses the minimum age
zed-acp-pin-update --auto     # what the timer runs
zed-acp-pin-update audit      # advisories in the installed tree
```

`ZED_ACP_PIN_MIN_AGE_DAYS` overrides the minimum age, `ZED_ACP_PIN_DIR` the install directory.

To roll back, swap `~/.local/share/zed-acp-pin.previous` back into place and restart Zed.

## pi-acp-pin

The same pin for pi in Zed: it installs the pi ACP adapter (npm `pi-acp`, [svkozak/pi-acp](https://github.com/svkozak/pi-acp)) together with pi itself (`@earendil-works/pi-coding-agent`), each with its own release cycle and cutoff. Same rules as above: daily timer at 09:00, newest releases older than seven days, `npm install --before` for the whole dependency tree, signature audit, staged swap with the previous pair in `pi-acp-pin.previous`, advisories to `$XDG_RUNTIME_DIR/pi-acp/pin-update.json` and a desktop notification. The package ships no code itself.

Differences to `zed-acp-pin`:

- The adapter only mediates between Zed and pi and starts it from the `PATH`; the launcher puts the pinned pi first on it, so Zed runs adapter and pi as one pinned pair. A native pi for the terminal is untouched by this and keeps updating itself. To run it on the pin as well, replace it with a wrapper that starts the pinned copy.
- `PI_NO_UPDATE_CHECK=1` keeps the pinned pi from updating itself past the pin.
- The smoke test of an installed release only checks that both bundles load and the argument path runs, there is no Claude-style permission presentation to verify.
- No proxy. Permissions are handled by a gate extension in `~/.pi/agent/extensions`, not by the package. The launcher passes the permission window in `PI_PERMISSION_POPUP`, and the gate opens it in rpc mode with the full command or diff and the latest thinking. Closing the window without an answer, or a missing `gjs`, falls back to the card of Zed, and aborting the turn closes the window. The window needs `gjs` and `gir1.2-gtk-3.0`, which are recommended rather than required for this reason.

### Setup

```bash
sudo apt install pi-acp-pin
pi-acp-pin-update latest
systemctl --user daemon-reload
systemctl --user start pi-acp-pin-update.timer
```

In `~/.config/zed/settings.json`:

```json
"agent_servers": {
  "pi-acp": { "type": "custom", "command": "pi-acp-pin" }
}
```

The registry entry of the same name resolves the newest release through npx on every start, without a minimum age, and should be removed for the pin to be effective.

`PI_ACP_PIN_MIN_AGE_DAYS` overrides the minimum age, `PI_ACP_PIN_DIR` the install directory. To roll back, swap `~/.local/share/pi-acp-pin.previous` back into place and restart Zed.

## pi-acp-sandbox

Runs the same pinned pi in a rootless podman container, as one agent server next to `pi-acp-pin`. Pi works alone in it, without the permission gate. It uses the same container as `zed-acp-sandbox`: firewall with allowlisted DNS, protected git and podman inside, one image store per project.

```json
"agent_servers": {
  "pi-sandbox": { "type": "custom", "command": "pi-acp-sandbox" }
}
```

### Setup

```bash
sudo apt install pi-acp-sandbox
pi-api-key melious set     # paste the melious key, it goes into the os keyring
pi-api-key anthropic set   # optional, unlocks the anthropic models
pi-acp-sandbox build     # builds the local image, otherwise the first start in Zed does it
```

### What it does

- **Config:** every start copies an allowlisted part of the host `~/.pi/agent` fresh into the per-project state: `AGENTS.md`, `APPEND_SYSTEM.md`, `settings.json`, `agents`, `extensions`, `skills`, `prompts` and `bin` (`fd` and `rg`, which pi would otherwise try to download past the firewall). Changes apply from the next session on. A copy rather than a read-only mount is needed, since pi locks files next to its config. Credentials, caches, trust decisions and a git history of the config stay on the host. `agent/sessions` is overlaid with the real host session store: sandbox sessions appear there and `pi --continue` and `/resume` find them.
- **Keys:** the launcher reads the api keys from the os keyring (Secret Service over D-Bus, `pi-api-key <provider>` manages them) and passes them into the container as `MELIOUS_API_KEY` and `ANTHROPIC_API_KEY`, by name only, so they stay off the podman command line. The melious extension reads the env first. Anthropic is optional, without a key `api.anthropic.com` stays closed. On the host, pi reaches the anthropic key through a command reference in `~/.pi/agent/auth.json`: `{"anthropic": {"type": "api_key", "key": "!pi-api-key anthropic get"}}`.
- **Gate off:** `PI_SANDBOX=1` in the container tells a permission gate in `~/.pi/agent/extensions` to stand aside, so pi works alone. On the host, `pi-acp-pin` and the terminal run with the gate.
- **Network:** strict by default, the allowlist plus `api.melious.ai`, and `api.anthropic.com` with an anthropic key. Extra domains and per-project settings live in `~/.config/pi-acp-sandbox/settings.json`, same schema as the one of `zed-acp-sandbox` (`network`, `domains`, `projects`, `kvm`, `gpu`, `mounts`).
- **Project:** same rules as yolo there: git repository needed, `.git/hooks` and `.git/config` read-only, a git wrapper refuses `push`, `prune`, `reflog expire` and `gc --prune=now`. Project trust cannot ask in RPC mode, project `.pi` resources are skipped.
- **Updates:** `pi-acp-sandbox-maintain.timer` rebuilds the image without cache every Monday at 10:00 and prunes, like the one of `zed-acp-sandbox`.

### Debugging

```bash
pi-acp-sandbox shell                    # bash in the sandbox of the current directory
pi-acp-sandbox shell cat /run/dnsmasq/dnsmasq.log   # dns queries, refused ones have no forwarded line
```

## zed-acp-sandbox

Runs the pinned agent in a rootless podman container, as two agent servers next to `zed-acp-pin`:

| Agent server | Runtime | Permission prompts | Use |
|---|---|---|---|
| `zed-acp-pin` | host node | yes | administration and planning across projects |
| `zed-acp-sandbox work` | container | yes | work inside one project |
| `zed-acp-sandbox yolo` | container | no (`bypassPermissions`) | implementing a finished plan |

### Setup

```bash
sudo apt install zed-acp-sandbox
zed-acp-sandbox build     # builds the local image, otherwise the first start in Zed does it
zed-acp-sandbox login     # creates a long-lived token with the pinned claude, checks it and stores it in the keyring
```

```json
"agent_servers": {
  "zed-admin": { "type": "custom", "command": "zed-acp-pin" },
  "zed-work": { "type": "custom", "command": "zed-acp-sandbox", "args": ["work"] },
  "zed-yolo": { "type": "custom", "command": "zed-acp-sandbox", "args": ["yolo"] }
}
```

### What the sandbox does

- **Project:** Zed starts the agent in the first folder of the window, which is mounted under its host path. Further folders of the same window are not mounted, so the sandbox expects one folder per window.
- **Network:** In `strict` mode a dnsmasq inside the container resolves only allowlisted domains and adds their addresses to the firewall on the fly. This keeps CDNs with rotating addresses working and refuses DNS for every other name. Only dnsmasq may send DNS to the outside. The default list covers Anthropic, GitHub, npm, crates.io, `static.rust-lang.org` (rustup components such as clippy and rustfmt), Debian and the registries Docker Hub, Quay, GHCR and openCoDE; for openCoDE this includes `gitlab.opencode.de` for the pull token and `s3b.wx-one.com`, to which blob downloads redirect.
- **Podman inside:** Projects build and test through their own `Containerfile`. Inner containers share the network of the sandbox, so the firewall applies to them as well. Each project has its own image store (volume `zed-acp-sandbox-<hash of the path>`), so concurrent sandboxes do not share runtime state and one project cannot plant images for another. Base images are therefore pulled once per project.
- **Git:** `.git` is writable, so yolo can commit. `.git/hooks` and `.git/config`, including those of submodules, are mounted read-only, since they would run on the host with the next git call there. A git wrapper rejects `push`, `prune`, `reflog expire` and `gc --prune=now`. This is a hurdle against mistakes, not a boundary.
- **Agent config of the project:** In `yolo`, `.claude` and an existing `.mcp.json` of the project are mounted read-only, since `zed-acp-pin` loads them on the host. A missing `.claude` is created empty. A new `.mcp.json` can still be written, project MCP servers ask for approval before they start.
- **Claude config:** Each profile has its own config dir in `~/.local/share/zed-acp-sandbox/<profile>/`. `CLAUDE.md`, skills, agents, commands and output styles of `~/.claude` are mounted read-only, `settings.json` is copied without hooks and status line. A writable `~/.claude` would let a session place hooks that `zed-acp-pin` then runs on the host.
- **Login:** The sandbox uses a token from `claude setup-token` via `CLAUDE_CODE_OAUTH_TOKEN`, read from the keyring over D-Bus (Secret Service). Sharing `~/.claude/.credentials.json` would let a refresh in the sandbox rotate the token under host sessions, because Claude locks the refresh per config dir.

### Host config

Network settings are read from `~/.config/zed-acp-sandbox/settings.json`, never from the project, so a session cannot open its own firewall:

```json
{
  "domains": ["registry.gitlab.com"],
  "projects": {
    "/home/user/project": {
      "network": "lax",
      "domains": ["example.org"],
      "kvm": true,
      "gpu": true,
      "mounts": ["/home/user/project-assets"]
    }
  }
}
```

`kvm` passes `/dev/kvm` into the sandbox, for projects that start VMs.

`gpu` passes the render nodes `/dev/dri/renderD*` into the sandbox, for projects that render or compute on the GPU, for example headless screenshots of a game. The primary nodes `card*` stay outside, so the sandbox can neither drive a display nor change modes. Access works through the seat ACL of the logged-in user, `keep-groups` additionally keeps the `render` group. An inner container needs `--device /dev/dri/renderD128` itself. Windows cannot be shown this way: Xvfb has no DRI3, so Vulkan finds no present mode there, and the project has to render into an image instead.

`mounts` adds host directories read-only under their own path, for example licensed assets kept outside the repository. Missing paths are skipped with a note, `/`, `$HOME` and the config directories (`.claude`, `.config`, `.local`, `.ssh`, `.gnupg`) are refused.

### Permission window

Permission prompts of Zed show little in its notification. With `"env": { "ZED_ACP_PERMISSION_POPUP": "1" }` on `zed-acp-pin` or `zed-work`, a proxy on the host also opens a window with the full command or diff, above all other windows and on every workspace. The first answer counts: a click in the window closes the dialog in Zed, an answer in Zed closes the window, and closing the window leaves the request open in Zed. `yolo` has no prompts and ignores the setting.

The window needs `gjs` and `gir1.2-gtk-3.0`, without them the request stays with Zed. It runs on XWayland, since Wayland clients cannot stay above other windows. It takes no focus, so a key press meant for another window does not reach it, and its buttons only react to the mouse. `AskUserQuestion` stays in Zed.

### Background subagents

Zed 1.30 announces the `subagents` client capability only behind its `acp-beta` feature flag ([`acp/v1.rs`](https://github.com/zed-industries/zed/blob/v1.30.2/crates/agent_servers/src/acp/v1.rs), `client_capabilities_for_agent`), which only Zed staff can enable ([`feature_flags.rs`](https://github.com/zed-industries/zed/blob/v1.30.2/crates/feature_flags/src/feature_flags.rs), "Overrides are a staff-only affordance"). Without the capability, the agent holds a turn open until every background subagent that it started has finished (`endsTurnsWithLiveSubagents` and `Turn.deferredSettle` in `claude-agent-acp` 0.109.0, `dist/v1/acp-agent.js`). Zed then queues each new message until all of them are done. `agent-proxy.mjs` therefore adds `clientCapabilities.subagents` to the `initialize` request. It sits in front of every agent server, and in front of the permission window where that is enabled. With the proxy, a turn ends with its answer. The notification of a finished subagent starts a turn of its own, which Zed shows as well.

Zed drops the updates of the child sessions with a warning in its log (`Ignoring a subagents update … Zed did not advertise the subagents capability`). As a result, the live view of a running subagent is missing, and only its result arrives through the main agent. Once Zed enables the capability for everyone, the proxy keeps the value that Zed sends and becomes redundant.

### Agent status

The same proxy writes what its agent server is doing to `$XDG_RUNTIME_DIR/zed-acp/<pid>.json`, for the panel indicator of `xiws` in [xi-extensions](https://github.com/xi72yow/xi-extensions). The file holds the server (`pin`, `work`, `yolo`) and, per session, the project directory, the title, the state (`RUNNING`, `IDLE`, `WAITING_PERMISSION`), the used context window and the last tool call. It also lists the subagents with title, state, start and end, and their last ten tool calls with status. Zed sends no message when a thread is closed, so a session stays until its agent server ends. Of the finished subagents the ten most recent per session are kept, a long thread would pile them up otherwise. A loaded thread replays its subagents as already finished, their start time stays empty then. The file is written atomically, and it is removed when the agent server ends. Zed tends to kill agent servers hard, so every proxy removes files of processes that no longer exist when it starts.

The limits of the subscription come along as well. The adapter attaches them to every `usage_update` under `_meta["_claude/rateLimit"]`, the proxy keeps the five hour and the seven day window with utilization, reset time and status as `rateLimit`. They belong to the account, so every agent server reports the same values, the newest one is the current. The field is an extension of the adapter rather than part of ACP and may change with an update of the agent.

A turn that the agent starts on its own, for example after a subagent has finished, has no end message. It counts as `RUNNING` until the agent has sent nothing for 15 seconds.

### Handoff

One project uses three sessions, in one Zed window:

| Role | Agent server | Result |
|---|---|---|
| Planner | `zed-admin` | plan, `TASK.md` on a new branch |
| Worker | `zed-yolo` | commits, `REPORT.md` |
| Verify | `zed-work` | `VERIFY.md`, no code changes |

The skill `/yolo-handoff` runs in the planner and prints the first prompt for the other two. `zed-acp-sandbox install-skills` links it to `~/.claude/skills`, once after installing the package.

Worker and verify run one after the other. Both use the same working tree and the same inner image store, which does not support podman running in two sandboxes at once. Their sessions may stay open in between. The planner runs on the host and reads what the sandbox produced, so the skill treats `REPORT.md`, `VERIFY.md` and the diff as data and checks agent config before a merge.

### Debugging

```bash
zed-acp-sandbox shell work                       # bash in the sandbox of the current directory
zed-acp-sandbox shell work cat /run/dnsmasq/dnsmasq.log   # dns queries, refused ones have no forwarded line
```

Zed shows the stderr of the launcher under `dev: open acp logs`. With `"env": { "ZED_ACP_TRACE": "/tmp/zed-acp-trace.jsonl" }` on an agent server, `agent-proxy.mjs` appends every message in both directions to that file, with a timestamp and `>` for Zed to agent or `<` for agent to Zed.

### Updates and cleanup

- The agent itself comes from `zed-acp-pin` and is mounted read-only, it needs no rebuild.
- The local image is rebuilt on the next start when its sources change, for example after Dependabot moved the digest of the Debian or node base.
- `zed-acp-sandbox-maintain.timer` runs `zed-acp-sandbox maintain` every Monday at 10:00: a rebuild without cache, so Debian security updates arrive in between, then `prune`.
- `zed-acp-sandbox prune` removes unused images of the sandbox on the host, found by the label `zed-acp-sandbox`, and everything unused in the image store of each project. A store whose sandbox is running is skipped, since a separate podman would not see its inner containers as running. The store of a project directory that no longer exists is removed. Images and volumes of other projects stay untouched.
- A running sandbox keeps its image, it is removed by the next prune.

### Limits

- Changes in the working tree can still reach the host later, for example through build scripts, the language servers of Zed or Zed tasks. They should be reviewed before building on the host. Commits can also carry `.claude` past the read-only mount, so a diff of that path belongs before every merge.
- `/proc` of the sandbox is unmasked, which nested podman needs to mount its own `/proc`. Writes there stay denied by the host kernel.
- With `gpu`, the sandbox shares the GPU with the desktop. A hang or reset of the GPU caused there can also affect the session on the host, and the kernel driver becomes part of the attack surface.

## Permission title check

Versions 0.71.0 up to the fix in [#1070](https://github.com/agentclientprotocol/claude-agent-acp/pull/1070) showed the model-written description instead of the shell command in the permission card ([#1068](https://github.com/agentclientprotocol/claude-agent-acp/issues/1068)). The update rejects releases that bring this regression back, since approving a command without seeing it defeats the prompt.
