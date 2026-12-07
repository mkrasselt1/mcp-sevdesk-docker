#!/usr/bin/env node
/**
 * Usage: docker run --rm -it mkrasselt1/mcp-sevdesk node dist/cli/hash-password.js
 * Prompts for a password (hidden input) and prints a scrypt hash for ADMIN_PASSWORD_HASH / users.json.
 * Non-interactive: echo -n 'passwort' | docker run --rm -i mkrasselt1/mcp-sevdesk node dist/cli/hash-password.js
 */
import { hashPassword } from "../auth/users.js";

async function readPassword(): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = "";
    for await (const chunk of stdin) data += chunk;
    return data.replace(/\r?\n$/, "");
  }
  process.stderr.write("Passwort: ");
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let pw = "";
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stderr.write("\n");
          return resolve(pw);
        }
        if (c === "\u0003") process.exit(130); // Ctrl+C
        if (c === "\u007f" || c === "\b") pw = pw.slice(0, -1);
        else pw += c;
      }
    };
    stdin.on("data", onData);
  });
}

const password = await readPassword();
if (password.length < 12) {
  console.error("Passwort muss mindestens 12 Zeichen haben.");
  process.exit(1);
}
console.log(hashPassword(password));
