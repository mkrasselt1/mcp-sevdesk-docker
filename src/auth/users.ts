import { readFileSync, existsSync } from "node:fs";
import { scryptSync, scrypt, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
import { ALL_SCOPES, parseScopes, type Scope } from "../permissions.js";

export interface User {
  username: string;
  /** Format: scrypt$<salt b64>$<hash b64> */
  passwordHash: string;
  /** Maximum scopes this user may grant to an OAuth client. */
  scopes: Scope[];
  /** Optional per-user sevdesk API token; overrides SEVDESK_API_TOKEN. */
  sevdeskToken?: string;
  /** Whether this user uses SEVDESK_API_TOKEN when no own token is set (default: true). */
  useSharedToken: boolean;
}

const KEYLEN = 64;

/** Short fingerprint of a user's credentials; changes when the password hash changes. */
export function userFingerprint(user: User): string {
  return createHash("sha256").update(user.username + "\0" + user.passwordHash).digest("hex").slice(0, 24);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "base64");
  const expected = Buffer.from(parts[2], "base64");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Non-blocking variants for request handlers. */
export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEYLEN);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const expected = Buffer.from(parts[2], "base64");
  const actual = await scryptAsync(password, Buffer.from(parts[1], "base64"), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Used to keep the login response time constant for unknown usernames.
const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));

export class UserDirectory {
  private users = new Map<string, User>();

  constructor(private readonly file: string | undefined) {
    this.reload();
  }

  reload(): void {
    const users = new Map<string, User>();

    if (this.file && existsSync(this.file)) {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      if (!Array.isArray(raw)) throw new Error(`${this.file} must contain a JSON array of users`);
      for (const entry of raw) {
        if (typeof entry?.username !== "string" || typeof entry?.password_hash !== "string") {
          throw new Error(`${this.file}: each user needs "username" and "password_hash"`);
        }
        users.set(entry.username, {
          username: entry.username,
          passwordHash: entry.password_hash,
          scopes: Array.isArray(entry.scopes) ? parseScopes(entry.scopes.join(" ")) : ["sevdesk:read"],
          sevdeskToken: typeof entry.sevdesk_token === "string" ? entry.sevdesk_token : undefined,
          useSharedToken: entry.use_shared_token !== false,
        });
      }
    }

    // Convenience: single admin user from environment variables.
    const adminName = process.env.ADMIN_USERNAME;
    if (adminName) {
      let hash = process.env.ADMIN_PASSWORD_HASH;
      if (!hash && process.env.ADMIN_PASSWORD) {
        if (process.env.ADMIN_PASSWORD.length < 12) {
          throw new Error("ADMIN_PASSWORD must be at least 12 characters");
        }
        hash = hashPassword(process.env.ADMIN_PASSWORD);
      }
      if (!hash) throw new Error("ADMIN_USERNAME requires ADMIN_PASSWORD_HASH or ADMIN_PASSWORD");
      users.set(adminName, {
        username: adminName,
        passwordHash: hash,
        scopes: process.env.ADMIN_SCOPES ? parseScopes(process.env.ADMIN_SCOPES) : ALL_SCOPES,
        useSharedToken: true,
      });
    }

    this.users = users;
  }

  get size(): number {
    return this.users.size;
  }

  get(username: string): User | undefined {
    return this.users.get(username);
  }

  async authenticate(username: string, password: string): Promise<User | undefined> {
    const user = this.users.get(username);
    const ok = await verifyPasswordAsync(password, user?.passwordHash ?? DUMMY_HASH);
    return ok && user ? user : undefined;
  }
}
