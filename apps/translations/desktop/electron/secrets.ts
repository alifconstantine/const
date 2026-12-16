import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  formatTokenHint,
  parseJwtDisplayProfile,
  type AuthUserProfile,
} from "./auth-state";

export interface SecretCipher {
  encrypt: (plain: string) => Buffer;
  decrypt: (encrypted: Buffer) => string;
}

export interface AuthSecretsVaultOptions {
  storePath?: string;
  cipher?: SecretCipher;
  requireCipher?: boolean;
}

interface PersistedSecrets {
  constToken?: string;
  constRefreshToken?: string;
  byokKeys?: Record<string, string>;
}

/**
 * OS-encrypted secret vault for Const Accounts session tokens and BYOK credentials.
 * Backed by Electron `safeStorage` on desktop; writes atomically with `0600` permissions.
 * Never persists plaintext when `requireCipher` is true.
 */
export class AuthSecretsVault {
  private readonly storePath: string;
  private readonly cipher?: SecretCipher;
  private readonly requireCipher: boolean;
  private loaded = false;
  private secrets: PersistedSecrets = {};

  constructor(options: AuthSecretsVaultOptions = {}) {
    this.storePath =
      options.storePath ??
      path.join(os.homedir(), ".const", "translations", "auth-secrets.enc");
    this.cipher = options.cipher;
    this.requireCipher = options.requireCipher ?? true;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const rawBuf = fs.readFileSync(this.storePath);
      if (!rawBuf.length) return;

      let jsonText: string;
      if (this.cipher) {
        try {
          jsonText = this.cipher.decrypt(rawBuf);
        } catch {
          this.secrets = {};
          return;
        }
      } else if (this.requireCipher) {
        this.secrets = {};
        return;
      } else {
        jsonText = rawBuf.toString("utf8");
      }

      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const clean: PersistedSecrets = {};
        if (typeof parsed.constToken === "string" && parsed.constToken.trim()) {
          clean.constToken = parsed.constToken.trim();
        }
        if (typeof parsed.constRefreshToken === "string" && parsed.constRefreshToken.trim()) {
          clean.constRefreshToken = parsed.constRefreshToken.trim();
        }
        if (
          parsed.byokKeys &&
          typeof parsed.byokKeys === "object" &&
          !Array.isArray(parsed.byokKeys)
        ) {
          const cleanByok: Record<string, string> = {};
          for (const [providerId, value] of Object.entries(
            parsed.byokKeys as Record<string, unknown>,
          )) {
            const cleanId = providerId.trim();
            if (cleanId && typeof value === "string" && value.trim()) {
              cleanByok[cleanId] = value.trim();
            }
          }
          if (Object.keys(cleanByok).length > 0) {
            clean.byokKeys = cleanByok;
          }
        }
        this.secrets = clean;
      }
    } catch {
      this.secrets = {};
    }
  }

  private persist(): void {
    if (this.requireCipher && !this.cipher) {
      throw new Error("OS encrypted storage (safeStorage) is unavailable.");
    }
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const json = JSON.stringify(this.secrets);
    const tmp = `${this.storePath}.${process.pid}.tmp`;

    if (this.cipher) {
      const encrypted = this.cipher.encrypt(json);
      fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
      fs.renameSync(tmp, this.storePath);
      return;
    }

    fs.writeFileSync(tmp, json, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.storePath);
  }

  private hasAnySecrets(): boolean {
    if (this.secrets.constToken || this.secrets.constRefreshToken) return true;
    return Boolean(this.secrets.byokKeys && Object.keys(this.secrets.byokKeys).length > 0);
  }

  private persistOrCleanup(): void {
    if (!this.hasAnySecrets()) {
      if (fs.existsSync(this.storePath)) {
        fs.unlinkSync(this.storePath);
      }
      return;
    }
    if (this.cipher || !this.requireCipher) {
      this.persist();
    } else if (fs.existsSync(this.storePath)) {
      fs.unlinkSync(this.storePath);
    }
  }

  public isEncryptionAvailable(): boolean {
    return Boolean(this.cipher);
  }

  public setConstTokens(token: string, refreshToken?: string): void {
    this.ensureLoaded();
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new Error("Cannot store empty authentication token.");
    }
    this.secrets.constToken = cleanToken;
    const cleanRefresh = refreshToken?.trim();
    if (cleanRefresh) {
      this.secrets.constRefreshToken = cleanRefresh;
    } else {
      delete this.secrets.constRefreshToken;
    }
    this.persist();
  }

  public hasConstToken(): boolean {
    this.ensureLoaded();
    return Boolean(this.secrets.constToken);
  }

  public getConstToken(): string | null {
    this.ensureLoaded();
    return this.secrets.constToken ?? null;
  }

  public getTokenHint(): string | null {
    const token = this.getConstToken();
    return token ? formatTokenHint(token) : null;
  }

  public getDisplayProfile(): AuthUserProfile | null {
    const token = this.getConstToken();
    return token ? parseJwtDisplayProfile(token) : null;
  }

  public clearConstTokens(): void {
    this.ensureLoaded();
    if (!this.secrets.constToken && !this.secrets.constRefreshToken) return;
    delete this.secrets.constToken;
    delete this.secrets.constRefreshToken;
    this.persistOrCleanup();
  }

  public setProviderKey(providerId: string, apiKey: string): void {
    this.ensureLoaded();
    const cleanId = providerId.trim();
    const cleanKey = apiKey.trim();
    if (!cleanId) {
      throw new Error("Provider ID is required.");
    }
    if (!cleanKey) {
      throw new Error("Cannot store empty API key.");
    }
    if (!this.secrets.byokKeys) {
      this.secrets.byokKeys = {};
    }
    this.secrets.byokKeys[cleanId] = cleanKey;
    this.persist();
  }

  public getProviderKey(providerId: string): string | null {
    this.ensureLoaded();
    const cleanId = providerId.trim();
    return cleanId ? this.secrets.byokKeys?.[cleanId] ?? null : null;
  }

  public hasProviderKey(providerId: string): boolean {
    return Boolean(this.getProviderKey(providerId));
  }

  public getProviderKeyHint(providerId: string): string | null {
    const key = this.getProviderKey(providerId);
    return key ? formatTokenHint(key) : null;
  }

  public clearProviderKey(providerId: string): void {
    this.ensureLoaded();
    const cleanId = providerId.trim();
    if (!cleanId || !this.secrets.byokKeys?.[cleanId]) return;
    delete this.secrets.byokKeys[cleanId];
    if (Object.keys(this.secrets.byokKeys).length === 0) {
      delete this.secrets.byokKeys;
    }
    this.persistOrCleanup();
  }

  public listConfiguredProviderIds(): string[] {
    this.ensureLoaded();
    return this.secrets.byokKeys ? Object.keys(this.secrets.byokKeys) : [];
  }
}
