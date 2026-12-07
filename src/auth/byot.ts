/**
 * "Bring your own token": users sign in with their own sevdesk API key instead of a local account.
 * Only active when SEVDESK_API_TOKEN is NOT set (otherwise the server is bound to one company account
 * and self-registration would hand that account to anyone).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface SevdeskIdentity {
  /** Stable principal name: "sevdesk:<clientId|?>:key:<key fingerprint>". */
  principal: string;
  /** Human-readable label for logs/consent page. */
  label: string;
  /** sevdesk company (SevClient) id, if it could be determined. */
  clientId?: string;
}

export class KeyVault {
  private readonly key: Buffer;

  /** Uses ENCRYPTION_KEY if set, otherwise a random key persisted at keyFile (mode 0600). */
  constructor(secret: string | undefined, keyFile: string) {
    if (secret) {
      this.key = createHash("sha256").update(secret).digest();
    } else if (existsSync(keyFile)) {
      this.key = Buffer.from(readFileSync(keyFile, "utf8").trim(), "base64");
    } else {
      this.key = randomBytes(32);
      writeFileSync(keyFile, this.key.toString("base64"), { mode: 0o600 });
      console.error(`[byot] generated encryption key at ${keyFile} – set ENCRYPTION_KEY to keep it outside the data volume`);
    }
    if (this.key.length !== 32) throw new Error("Invalid encryption key");
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
  }

  decrypt(blob: string): string | undefined {
    try {
      const [v, iv, tag, ct] = blob.split(":");
      if (v !== "v1") return undefined;
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64"));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
    } catch {
      return undefined;
    }
  }
}

export function keyFingerprint(apiKey: string): string {
  return createHash("sha256").update("sevdesk-key\0" + apiKey).digest("hex").slice(0, 24);
}

/**
 * Validates a sevdesk API key against the sevdesk API and returns the identity behind it.
 * Returns undefined for an invalid key; throws if sevdesk is unreachable.
 */
export async function identifySevdeskKey(apiKey: string, baseUrl: string): Promise<SevdeskIdentity | undefined> {
  if (!/^[0-9a-fA-F]{32}$/.test(apiKey)) return undefined;
  const get = (path: string) =>
    globalThis.fetch(`${baseUrl}${path}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });

  const res = await get("/SevUser");
  if (res.status === 401 || res.status === 403) return undefined;
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { objects?: any[] };
    // /SevUser may list all users of the company, so only the company (SevClient) id is trusted here;
    // the individual key holder is identified by the key fingerprint.
    const u = Array.isArray(body.objects) ? body.objects[0] : undefined;
    const clientId = u?.sevClient?.id != null && /^\d+$/.test(String(u.sevClient.id)) ? String(u.sevClient.id) : undefined;
    if (clientId) {
      return { principal: `sevdesk:${clientId}:key:${keyFingerprint(apiKey)}`, label: `sevdesk-Firma ${clientId}`, clientId };
    }
  }

  // Fallback: a cheap authenticated endpoint just to validate the key.
  const check = await get("/Tools/bookkeepingSystemVersion");
  if (check.status === 401 || check.status === 403) return undefined;
  if (!check.ok) throw new Error(`sevdesk returned ${check.status}`);
  return { principal: `sevdesk:?:key:${keyFingerprint(apiKey)}`, label: "sevdesk-Konto" };
}
