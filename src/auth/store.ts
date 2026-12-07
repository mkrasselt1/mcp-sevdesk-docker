import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import type { OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Scope } from "../permissions.js";

export interface TokenRecord {
  clientId: string;
  username: string;
  scopes: Scope[];
  resource: string;
  expiresAt: number; // ms epoch
  /** Grant family id for refresh reuse detection and revocation. */
  family?: string;
  /** Fingerprint of the user's password hash at grant time; mismatch => token invalid. */
  fingerprint?: string;
  /** BYOT: the user's sevdesk API key, AES-256-GCM encrypted. */
  sevdeskKeyEnc?: string;
}

export interface ClientMeta {
  createdAt: number;
  lastUsedAt?: number;
}

interface StoreData {
  clients: Record<string, OAuthClientInformationFull>;
  accessTokens: Record<string, TokenRecord>; // key = sha256(token)
  refreshTokens: Record<string, TokenRecord & { used?: boolean }>; // key = sha256(token)
  clientMeta?: Record<string, ClientMeta>;
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Tiny JSON-file store. Tokens are only stored as SHA-256 hashes, so a leaked
 * store file does not reveal usable bearer tokens.
 */
export class JsonStore {
  data: StoreData = { clients: {}, accessTokens: {}, refreshTokens: {}, clientMeta: {} };

  get clientMeta(): Record<string, ClientMeta> {
    return (this.data.clientMeta ??= {});
  }

  constructor(private readonly file: string) {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoreData>;
      this.data = {
        clients: parsed.clients ?? {},
        accessTokens: parsed.accessTokens ?? {},
        refreshTokens: parsed.refreshTokens ?? {},
        clientMeta: parsed.clientMeta ?? {},
      };
    } else {
      mkdirSync(dirname(file), { recursive: true });
    }
    this.prune();
  }

  prune(): void {
    const now = Date.now();
    for (const map of [this.data.accessTokens, this.data.refreshTokens]) {
      for (const [k, v] of Object.entries(map)) if (v.expiresAt < now) delete map[k];
    }
    this.save();
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
