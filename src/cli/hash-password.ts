#!/usr/bin/env node
/** Usage: node dist/cli/hash-password.js  (reads the password from stdin, prints a scrypt hash for users.json) */
import { createInterface } from "node:readline";
import { hashPassword } from "../auth/users.js";

const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
rl.question("Passwort: ", (password) => {
  rl.close();
  if (password.length < 12) {
    console.error("Passwort muss mindestens 12 Zeichen haben.");
    process.exit(1);
  }
  console.log(hashPassword(password));
});
