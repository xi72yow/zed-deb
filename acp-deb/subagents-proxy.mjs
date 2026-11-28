#!/usr/bin/env node
// stdio proxy between zed and the acp agent: announces the subagents capability that zed only
// offers behind its staff-only acp-beta flag. without it the agent holds every turn open while
// background subagents run, so zed queues every message until they are done
// usage: subagents-proxy.mjs <agent command> [args...]

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const [command, ...args] = process.argv.slice(2);

const agent = spawn(command, args, { stdio: ["pipe", "inherit", "inherit"] });

function withSubagents(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return line;
  }
  if (message?.method !== "initialize") return line;
  const capabilities = (message.params.clientCapabilities ??= {});
  capabilities.subagents ??= {};
  return JSON.stringify(message);
}

createInterface({ input: process.stdin })
  .on("line", (line) => agent.stdin.write(`${withSubagents(line)}\n`))
  .on("close", () => agent.stdin.end());

agent.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    agent.kill(signal);
    process.exit(1);
  });
}
