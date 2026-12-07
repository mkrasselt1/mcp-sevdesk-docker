/**
 * Tenants (BYOT mode): one tenant per sevdesk company, owned by the sevdesk API key that created it.
 * The owner manages sub-users at /admin. Sub-users log in with username/password, use the tenant's
 * (encrypted) sevdesk key and only get the scopes the owner assigned.
 *
 * Ownership rules (prevents takeover by other key holders of the same company):
 *  - Only the owner key can manage the tenant or replace its key (explicit action at /admin).
 *  - Another key of the same company can take over only if the stored owner key is no longer valid at sevdesk.
 *  - OAuth logins with a key never change the tenant.
 */
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { hashPasswordAsync, verifyPasswordAsync, hashPassword } from "./users.js";
import { parseScopes, type Scope } from "../permissions.js";
import type { KeyVault } from "./byot.js";

export interface SubUser {
  passwordHash: string;
  scopes: Scope[];
  createdAt: number;
}

export interface Tenant {
  id: string; // sevdesk SevClient id
  label: string;
  keyEnc: string;
  keyFingerprint: string; // fingerprint of the owner key
  updatedAt: number;
  users: Record<string, SubUser>;
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,49}$/;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const DUMMY = hashPassword("dummy-password-for-timing");

export function subUserPrincipal(tenantId: string, username: string): string {
  return `t:${tenantId}:${username}`;
}

export function subUserFingerprint(tenantId: string, username: string, u: SubUser): string {
  return createHash("sha256").update(`${tenantId}\0${username}\0${u.passwordHash}`).digest("hex").slice(0, 24);
}

export class TenantStore {
  private tenants: Record<string, Tenant> = Object.create(null);

  constructor(
    private readonly file: string,
    private readonly vault: KeyVault,
    readonly limits: { maxTenants: number; maxUsersPerTenant: number }
  ) {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, Tenant>;
      for (const [id, t] of Object.entries(raw)) {
        t.users = Object.assign(Object.create(null), t.users ?? {});
        this.tenants[id] = t;
      }
    }
  }

  private save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.tenants), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  get(id: string): Tenant | undefined {
    return has(this.tenants, id) ? this.tenants[id] : undefined;
  }

  get count(): number {
    return Object.keys(this.tenants).length;
  }

  /** Creates the tenant, or replaces its owner key. Callers must have checked ownership rules. */
  setOwner(id: string, label: string, apiKey: string, keyFingerprint: string): Tenant {
    const existing = this.get(id);
    if (!existing && this.count >= this.limits.maxTenants) throw new Error("Maximale Anzahl Firmen erreicht");
    const t: Tenant = existing ?? { id, label, keyEnc: "", keyFingerprint: "", updatedAt: 0, users: Object.create(null) };
    t.keyEnc = this.vault.encrypt(apiKey);
    t.keyFingerprint = keyFingerprint;
    t.label = label;
    t.updatedAt = Date.now();
    this.tenants[id] = t;
    this.save();
    return t;
  }

  apiKey(t: Tenant): string | undefined {
    return this.vault.decrypt(t.keyEnc);
  }

  deleteTenant(id: string): void {
    delete this.tenants[id];
    this.save();
  }

  /** Global username lookup (usernames are unique across all tenants). */
  findUser(username: string): { tenant: Tenant; user: SubUser } | undefined {
    for (const t of Object.values(this.tenants)) {
      if (has(t.users, username)) return { tenant: t, user: t.users[username] };
    }
    return undefined;
  }

  async authenticate(username: string, password: string): Promise<{ tenant: Tenant; user: SubUser } | undefined> {
    const found = this.findUser(username);
    const ok = await verifyPasswordAsync(password, found?.user.passwordHash ?? DUMMY);
    return ok ? found : undefined;
  }

  async setUser(tenantId: string, username: string, opts: { password?: string; scopes: string[] }): Promise<void> {
    const t = this.get(tenantId);
    if (!t) throw new Error("Unbekannte Firma");
    const existing = has(t.users, username) ? t.users[username] : undefined;
    if (!existing && !opts.password) throw new Error("Passwort fehlt");
    if (!existing && Object.keys(t.users).length >= this.limits.maxUsersPerTenant) {
      throw new Error(`Maximal ${this.limits.maxUsersPerTenant} Unterbenutzer pro Firma`);
    }
    const passwordHash = opts.password ? await hashPasswordAsync(opts.password) : existing!.passwordHash;
    t.users[username] = { passwordHash, scopes: parseScopes(opts.scopes.join(" ")), createdAt: existing?.createdAt ?? Date.now() };
    this.save();
  }

  deleteUser(tenantId: string, username: string): void {
    const t = this.get(tenantId);
    if (t && has(t.users, username)) {
      delete t.users[username];
      this.save();
    }
  }
}
