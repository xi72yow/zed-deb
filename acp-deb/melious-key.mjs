// melious api key in the os keyring, read or written over d-bus
// usage: node melious-key.mjs get | set (key on stdin) | clear

import { entry } from "./keyring.mjs";

const key = entry("pi", "melious-api-key");

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").trim();
}

switch (process.argv[2]) {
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
    console.error("usage: melious-key.mjs get | set | clear");
    process.exit(2);
}
