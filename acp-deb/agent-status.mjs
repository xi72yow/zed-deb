// keeps what an agent server is doing in $XDG_RUNTIME_DIR/zed-acp/<pid>.json, for the panel
// indicator of xiws. it only reads the acp messages that pass the proxy

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// a turn the agent starts on its own, for example for a finished subagent, has no end message
const AUTONOMOUS_TURN_QUIET_MS = 15_000;
// zed never closes a session, a long thread would pile up finished subagents otherwise
const FINISHED_SUBAGENTS_KEPT = 10;
const TOOLS_KEPT = 10;
const WRITE_DELAY_MS = 250;

const iso = (time) => (time ? new Date(time).toISOString() : null);

// the adapter attaches the limits of the subscription to every usage update
function rateLimitOf(update) {
  const windows = update._meta?.["_claude/rateLimit"]?.unifiedWindows;
  if (!windows) return null;
  const window = (entry) =>
    entry ? { utilization: entry.utilization, resetsAt: iso(entry.resetsAt * 1000), status: entry.status.toUpperCase() } : null;
  return { fiveHour: window(windows.five_hour), sevenDay: window(windows.seven_day), updatedAt: iso(Date.now()) };
}

// zed kills an agent server hard, which leaves its file behind
function removeOrphans(directory) {
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    const pid = name.match(/^(\d+)\.json$/)?.[1];
    if (pid && !existsSync(`/proc/${pid}`)) rmSync(join(directory, name), { force: true });
  }
}

export function agentStatus(server) {
  const runtimeDir = process.env.XDG_RUNTIME_DIR;
  if (!runtimeDir) return { fromZed() {}, fromAgent() {}, remove() {} };

  const directory = join(runtimeDir, "zed-acp");
  const file = join(directory, `${process.pid}.json`);
  removeOrphans(directory);
  const sessions = new Map();
  const childParents = new Map();
  const pendingRequests = new Map();
  const openPrompts = new Map();
  const openPermissions = new Map();
  let rateLimit = null;
  let writeTimer;

  const session = (id) => {
    if (!sessions.has(id)) {
      sessions.set(id, { id, cwd: null, title: null, context: null, lastActivityAt: 0, tools: [], subagents: new Map() });
    }
    return sessions.get(id);
  };

  const stateOf = (entry, now) => {
    if ([...openPermissions.values()].includes(entry.id)) return "WAITING_PERMISSION";
    if ([...openPrompts.values()].includes(entry.id)) return "RUNNING";
    return now - entry.lastActivityAt < AUTONOMOUS_TURN_QUIET_MS ? "RUNNING" : "IDLE";
  };

  const keptSubagents = (entry) => {
    const all = [...entry.subagents.values()];
    const finished = all.filter((sub) => sub.endedAt).sort((a, b) => b.endedAt - a.endedAt);
    const dropped = new Set(finished.slice(FINISHED_SUBAGENTS_KEPT));
    return all.filter((sub) => !dropped.has(sub));
  };

  const snapshot = () => {
    const now = Date.now();
    return {
      pid: process.pid,
      server,
      updatedAt: iso(now),
      rateLimit,
      sessions: [...sessions.values()].map((entry) => ({
        id: entry.id,
        cwd: entry.cwd,
        title: entry.title,
        state: stateOf(entry, now),
        context: entry.context,
        lastActivityAt: iso(entry.lastActivityAt),
        lastTool: entry.tools.at(-1) ?? null,
        subagents: keptSubagents(entry).map((sub) => ({
          id: sub.id,
          title: sub.title,
          state: sub.state,
          stopReason: sub.stopReason,
          startedAt: iso(sub.startedAt),
          endedAt: iso(sub.endedAt),
          tools: sub.tools,
        })),
      })),
    };
  };

  const write = () => {
    writeTimer = undefined;
    mkdirSync(directory, { recursive: true });
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, JSON.stringify(snapshot()));
    renameSync(temporary, file);
  };

  const scheduleWrite = (delay = WRITE_DELAY_MS) => {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(write, delay);
  };

  const toolOf = (owner, update) => {
    if (update.sessionUpdate === "tool_call") {
      owner.tools.push({ id: update.toolCallId, title: update.title, kind: update.kind, status: update.status });
      owner.tools.splice(0, owner.tools.length - TOOLS_KEPT);
      return;
    }
    const tool = owner.tools.find((known) => known.id === update.toolCallId);
    if (!tool) return;
    tool.title = update.title ?? tool.title;
    tool.status = update.status ?? tool.status;
  };

  const onSubagent = (parent, update) => {
    childParents.set(update.sessionId, parent.id);
    const known = parent.subagents.get(update.sessionId);
    const state = update.state?.state === "running" ? "RUNNING" : "IDLE";
    // a loaded thread replays its subagents as finished, their start is unknown
    const startedAt = state === "RUNNING" ? Date.now() : null;
    const sub = known ?? { id: update.sessionId, title: null, startedAt, endedAt: null, tools: [] };
    sub.title = update.title ?? sub.title;
    sub.state = state;
    sub.stopReason = update.state?.stopReason?.toUpperCase() ?? null;
    sub.endedAt = sub.state === "IDLE" ? (sub.endedAt ?? Date.now()) : null;
    parent.subagents.set(sub.id, sub);
  };

  const onUpdate = ({ sessionId, update }) => {
    const parentId = childParents.get(sessionId);
    if (parentId) {
      const sub = sessions.get(parentId)?.subagents.get(sessionId);
      if (sub && update.sessionUpdate.startsWith("tool_call")) toolOf(sub, update);
      return;
    }
    const entry = session(sessionId);
    switch (update.sessionUpdate) {
      case "session_info_update":
        entry.title = update.title ?? entry.title;
        return;
      case "subagent_update":
        onSubagent(entry, update);
        return;
      case "usage_update":
        entry.context = { used: update.used, size: update.size };
        rateLimit = rateLimitOf(update) ?? rateLimit;
        return;
      case "tool_call":
      case "tool_call_update":
        toolOf(entry, update);
        break;
      case "agent_message_chunk":
      case "agent_thought_chunk":
        break;
      default:
        return;
    }
    entry.lastActivityAt = Date.now();
    setTimeout(scheduleWrite, AUTONOMOUS_TURN_QUIET_MS);
  };

  return {
    fromZed(message) {
      if (message.method) {
        if (message.id !== undefined) pendingRequests.set(JSON.stringify(message.id), message);
        if (message.method === "session/prompt") openPrompts.set(JSON.stringify(message.id), message.params.sessionId);
        return;
      }
      openPermissions.delete(JSON.stringify(message.id));
      scheduleWrite();
    },
    fromAgent(message) {
      if (message.method === "session/update") onUpdate(message.params);
      else if (message.method === "session/request_permission") {
        openPermissions.set(JSON.stringify(message.id), message.params.sessionId);
      } else if (message.method === "$/cancel_request") {
        openPermissions.delete(JSON.stringify(message.params?.requestId));
      } else if (!message.method && message.id !== undefined) {
        const key = JSON.stringify(message.id);
        const request = pendingRequests.get(key);
        pendingRequests.delete(key);
        openPrompts.delete(key);
        const id = message.result?.sessionId ?? request?.params?.sessionId;
        if (id && request?.params?.cwd) session(id).cwd = request.params.cwd;
      }
      scheduleWrite();
    },
    remove() {
      clearTimeout(writeTimer);
      rmSync(file, { force: true });
    },
  };
}
