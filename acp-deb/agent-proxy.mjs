#!/usr/bin/env node
// stdio proxy between zed and the acp agent
// - announces the subagents capability that zed only offers behind its staff-only acp-beta flag.
//   without it the agent holds every turn open while background subagents run, so zed queues
//   every message until they are done
// - publishes what the agent is doing for the panel indicator of xiws, see agent-status.mjs
// usage: agent-proxy.mjs <server name> <agent command> [args...]

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { agentStatus } from "./agent-status.mjs";

const [server, command, ...args] = process.argv.slice(2);
const TRACE = process.env.ZED_ACP_TRACE;

const agent = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
const status = agentStatus(server);

const trace = (direction, line) => TRACE && appendFileSync(TRACE, `${Date.now()} ${direction} ${line}\n`);

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function withSubagents(message) {
  const capabilities = (message.params.clientCapabilities ??= {});
  capabilities.subagents ??= {};
  return JSON.stringify(message);
}

createInterface({ input: agent.stdout }).on("line", (line) => {
  trace("<", line);
  process.stdout.write(`${line}\n`);
  const message = parse(line);
  if (message) status.fromAgent(message);
});

createInterface({ input: process.stdin })
  .on("line", (line) => {
    trace(">", line);
    const message = parse(line);
    if (message) status.fromZed(message);
    const forwarded = message?.method === "initialize" ? withSubagents(message) : line;
    agent.stdin.write(`${forwarded}\n`);
  })
  .on("close", () => agent.stdin.end());

function shutdown(code) {
  status.remove();
  process.exit(code);
}

agent.on("close", (code) => shutdown(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    agent.kill(signal);
    shutdown(1);
  });
}
