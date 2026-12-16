import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AuthSecretsVault, type SecretCipher } from "./secrets";

function createXorTestCipher(): SecretCipher {
  const key = 0x5a;
  return {
    encrypt(plain: string): Buffer {
      const buf = Buffer.from(plain, "utf8");
      for (let i = 0; i < buf.length; i += 1) {
        buf[i] = (buf[i] ?? 0) ^ key;
      }
      return buf;
    },
    decrypt(encrypted: Buffer): string {
      const copy = Buffer.from(encrypted);
      for (let i = 0; i < copy.length; i += 1) {
        copy[i] = (copy[i] ?? 0) ^ key;
      }
      return copy.toString("utf8");
    },
  };
}

test("AuthSecretsVault encrypts tokens on disk, masks preview, and refuses plaintext when cipher required", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-tl-vault-"));
  const storePath = path.join(tmpDir, "auth-secrets.enc");

  try {
    // 1. Refuses plaintext writes when requireCipher=true and no cipher is provided
    const unencryptedVault = new AuthSecretsVault({ storePath, requireCipher: true });
    assert.throws(() => unencryptedVault.setConstTokens("secret-token-value-1234"));

    // 2. Encrypted round-trip hides raw secret on disk and exposes safe display metadata
    const cipher = createXorTestCipher();
    const vault = new AuthSecretsVault({ storePath, cipher, requireCipher: true });
    const jwtPayload = Buffer.from(
      JSON.stringify({ name: "Alif", email: "alif@const.web.id" }),
    ).toString("base64url");
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${jwtPayload}.signature9999`;

    vault.setConstTokens(fakeJwt, "refresh_abcdef123456");

    const diskBytes = fs.readFileSync(storePath, "utf8");
    assert.equal(diskBytes.includes("signature9999"), false);
    assert.equal(diskBytes.includes("refresh_abcdef123456"), false);

    // Reload from disk in fresh instance
    const reloaded = new AuthSecretsVault({ storePath, cipher, requireCipher: true });
    assert.equal(reloaded.hasConstToken(), true);
    assert.equal(reloaded.getConstToken(), fakeJwt);
    assert.equal(reloaded.getTokenHint(), "eyJh••••9999");
    assert.deepEqual(reloaded.getDisplayProfile(), {
      name: "Alif",
      email: "alif@const.web.id",
      image: null,
    });

    reloaded.clearConstTokens();
    assert.equal(reloaded.hasConstToken(), false);
    assert.equal(reloaded.getConstToken(), null);

    // 3. BYOK provider keys encrypt independently and survive clearConstTokens()
    reloaded.setConstTokens(fakeJwt, "refresh_keep");
    reloaded.setProviderKey("openai", "sk-proj-super-secret-openai-9876");
    reloaded.setProviderKey("gemini", "AIzaSySecretGeminiKey12345");

    const diskAfterByok = fs.readFileSync(storePath, "utf8");
    assert.equal(diskAfterByok.includes("super-secret-openai"), false);
    assert.equal(diskAfterByok.includes("AIzaSySecretGeminiKey"), false);

    // Sign out Const token -> BYOK keys must remain intact
    reloaded.clearConstTokens();
    assert.equal(reloaded.hasConstToken(), false);

    const reloadedByok = new AuthSecretsVault({ storePath, cipher, requireCipher: true });
    assert.equal(reloadedByok.hasProviderKey("openai"), true);
    assert.equal(reloadedByok.getProviderKey("openai"), "sk-proj-super-secret-openai-9876");
    assert.equal(reloadedByok.getProviderKeyHint("openai"), "sk-p••••9876");
    assert.deepEqual(reloadedByok.listConfiguredProviderIds().sort(), ["gemini", "openai"]);

    assert.throws(() => reloadedByok.setProviderKey("openai", "   "));
    reloadedByok.clearProviderKey("openai");
    reloadedByok.clearProviderKey("gemini");
    assert.equal(reloadedByok.hasProviderKey("openai"), false);
    assert.equal(fs.existsSync(storePath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
