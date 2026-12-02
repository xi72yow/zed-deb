// provider api keys in the os keyring, read or written over d-bus
// usage: node api-key.mjs <provider> get | set (key on stdin) | clear

import { entry } from "./keyring.mjs";

const USAGE = "usage: api-key.mjs <provider> get | set | clear";
const [provider, command] = process.argv.slice(2);

if (!/^[a-z0-9-]+$/.test(provider ?? "")) {
  console.error(USAGE);
  process.exit(2);
}

// the melious entry predates this script, the account name keeps it reachable
const key = entry("pi", `${provider}-api-key`);

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").trim();
}

switch (command) {
  case "get": {
    const value = await key.get();
    if (!value) process.exit(1);
    process.stdout.write(value);
    break;
  }
  case "set": {
    const value = await readStdin();
    if (!value) {
      console.error("empty key, nothing stored");
      process.exit(1);
    }
    await key.set(value);
    break;
  }
  case "clear":
    await key.clear();
    break;
  default:
    console.error(USAGE);
    process.exit(2);
}
