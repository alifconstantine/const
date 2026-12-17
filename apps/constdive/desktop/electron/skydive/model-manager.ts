import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  SILERO_VAD_ASSET,
  SKYDIVE_LOCAL_MODEL_CATALOG,
  type SkydiveLocalModelCatalogItem,
  type SkydiveModelInstallState,
} from "./types";

interface ManifestRecord {
  id: string;
  kind: "stt" | "tts";
  installPath: string;
  installedBytes: number;
  installedAt: number;
}

type ManifestFile = Record<string, ManifestRecord>;

interface ActiveDownloadState {
  controller: AbortController;
  extracting: boolean;
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
}

export interface ModelManagerOptions {
  fetchImpl?: typeof fetch;
  extractTarBz2?: (archivePath: string, destDir: string) => Promise<void>;
  allowInsecureHttpForTests?: boolean;
}

function validateDownloadUrl(rawUrl: string, allowInsecureHttp = false): URL {
  const parsed = new URL(rawUrl);
  if (parsed.username || parsed.password) {
    throw new Error("Download URL must not embed credentials");
  }
  if (!allowInsecureHttp && parsed.protocol !== "https:") {
    throw new Error(`Refusing non-HTTPS model URL: ${parsed.protocol}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  return parsed;
}

async function fetchFollowingSafeRedirects(
  fetchFn: typeof fetch,
  rawUrl: string,
  signal: AbortSignal,
  allowInsecureHttp = false,
): Promise<Response> {
  let currentUrl = validateDownloadUrl(rawUrl, allowInsecureHttp).toString();
  for (let hop = 0; hop <= 5; hop++) {
    const res = await fetchFn(currentUrl, { redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error(`Redirect (${res.status}) missing Location header`);
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = validateDownloadUrl(nextUrl, allowInsecureHttp).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`Download failed (${res.status} ${res.statusText})`);
    }
    return res;
  }
  throw new Error("Too many HTTP redirects during model download");
}

function computeDirSize(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += computeDirSize(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

async function defaultExtractTarBz2(archivePath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  const winTar = "C:\\Windows\\System32\\tar.exe";
  const tarBin = process.platform === "win32" && fs.existsSync(winTar) ? winTar : "tar";
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(tarBin, ["-xjf", archivePath, "-C", destDir], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    proc.stderr?.on("data", (d) => {
      stderr += String(d);
    });
    proc.once("error", (err) => reject(err));
    proc.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

function moveDirReplacing(src: string, dst: string): void {
  if (fs.existsSync(dst)) {
    fs.rmSync(dst, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.renameSync(src, dst);
  } catch {
    fs.cpSync(src, dst, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

/**
 * Downloads, verifies, extracts, and manages local sherpa-onnx STT/TTS
 * model bundles inside `<diveHomeDir>/models/`.
 */
export class SkydiveModelManager {
  private readonly modelsRoot: string;
  private readonly manifestPath: string;
  private readonly downloadsDir: string;
  private readonly activeDownloads = new Map<string, ActiveDownloadState>();
  private readonly lastErrors = new Map<string, string>();
  private readonly fetchFn: typeof fetch;
  private readonly extractFn: (archivePath: string, destDir: string) => Promise<void>;
  private readonly allowInsecureHttp: boolean;

  constructor(diveHomeDir: string, options: ModelManagerOptions = {}) {
    this.modelsRoot = path.join(diveHomeDir, "models");
    this.manifestPath = path.join(this.modelsRoot, "manifest.json");
    this.downloadsDir = path.join(this.modelsRoot, ".downloads");
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    this.extractFn = options.extractTarBz2 ?? defaultExtractTarBz2;
    this.allowInsecureHttp = Boolean(options.allowInsecureHttpForTests);
  }

  public getModelsRoot(): string {
    return this.modelsRoot;
  }

  public getVadPath(): string | null {
    const p = path.join(this.modelsRoot, "stt", SILERO_VAD_ASSET.filename);
    return fs.existsSync(p) ? p : null;
  }

  public getInstalledModelDir(id: string): string | null {
    const manifest = this.readManifest();
    const rec = manifest[id];
    if (rec && fs.existsSync(rec.installPath)) {
      return rec.installPath;
    }
    const item = SKYDIVE_LOCAL_MODEL_CATALOG.find((m) => m.id === id);
    if (!item) return null;
    const candidate = path.join(this.modelsRoot, item.kind, item.id);
    return fs.existsSync(candidate) ? candidate : null;
  }

  public listModels(): SkydiveModelInstallState[] {
    const manifest = this.readManifest();
    return SKYDIVE_LOCAL_MODEL_CATALOG.map((item) => this.buildState(item, manifest));
  }

  public async downloadModel(
    id: string,
    onProgress?: (state: SkydiveModelInstallState) => void,
  ): Promise<SkydiveModelInstallState> {
    const item = SKYDIVE_LOCAL_MODEL_CATALOG.find((m) => m.id === id);
    if (!item) {
      throw new Error(`Unknown model ID: ${id}`);
    }
    if (this.activeDownloads.has(id)) {
      throw new Error(`Model download already in progress: ${id}`);
    }

    const controller = new AbortController();
    const dlState: ActiveDownloadState = {
      controller,
      extracting: false,
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: item.approxSizeMb * 1024 * 1024,
    };
    this.activeDownloads.set(id, dlState);
    this.lastErrors.delete(id);

    const emit = () => {
      onProgress?.(this.buildState(item, this.readManifest()));
    };
    emit();

    const archiveTmp = path.join(this.downloadsDir, `${id}.tar.bz2.part`);
    const stageDir = path.join(this.downloadsDir, `stage-${id}-${Date.now()}`);

    try {
      fs.mkdirSync(this.downloadsDir, { recursive: true });

      if (item.requiresVad && !this.getVadPath()) {
        await this.downloadSingleFile(
          SILERO_VAD_ASSET.url,
          path.join(this.modelsRoot, "stt", SILERO_VAD_ASSET.filename),
          controller.signal,
        );
      }

      await this.downloadSingleFile(
        item.archiveUrl,
        archiveTmp,
        controller.signal,
        (received, total) => {
          dlState.bytesDownloaded = received;
          dlState.totalBytes = total > 0 ? total : item.approxSizeMb * 1024 * 1024;
          dlState.percent =
            dlState.totalBytes > 0
              ? Math.min(96, Math.round((received / dlState.totalBytes) * 96))
              : 0;
          emit();
        },
      );

      dlState.extracting = true;
      dlState.percent = 97;
      emit();

      await this.extractFn(archiveTmp, stageDir);

      // Locate extracted content directory cleanly
      const expectedInner = path.join(stageDir, item.extractDir);
      let sourceDir = stageDir;
      if (fs.existsSync(expectedInner) && fs.statSync(expectedInner).isDirectory()) {
        sourceDir = expectedInner;
      } else {
        const children = fs.readdirSync(stageDir, { withFileTypes: true });
        if (children.length === 1 && children[0]!.isDirectory()) {
          sourceDir = path.join(stageDir, children[0]!.name);
        }
      }

      const finalDir = path.join(this.modelsRoot, item.kind, item.id);
      moveDirReplacing(sourceDir, finalDir);

      const bytes = computeDirSize(finalDir);
      const manifest = this.readManifest();
      manifest[item.id] = {
        id: item.id,
        kind: item.kind,
        installPath: finalDir,
        installedBytes: bytes,
        installedAt: Date.now(),
      };
      this.writeManifest(manifest);

      this.activeDownloads.delete(id);
      const doneState = this.buildState(item, manifest);
      onProgress?.(doneState);
      return doneState;
    } catch (err) {
      const msg = controller.signal.aborted
        ? "Download cancelled"
        : err instanceof Error
          ? err.message
          : String(err);
      this.activeDownloads.delete(id);
      if (!controller.signal.aborted) {
        this.lastErrors.set(id, msg);
      }
      onProgress?.(this.buildState(item, this.readManifest()));
      throw new Error(msg);
    } finally {
      try {
        if (fs.existsSync(archiveTmp)) fs.unlinkSync(archiveTmp);
      } catch {}
      try {
        if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {}
    }
  }

  public cancelDownload(id: string): boolean {
    const active = this.activeDownloads.get(id);
    if (!active) return false;
    active.controller.abort();
    return true;
  }

  public deleteModel(id: string): boolean {
    const item = SKYDIVE_LOCAL_MODEL_CATALOG.find((m) => m.id === id);
    if (!item) return false;
    if (this.activeDownloads.has(id)) {
      this.cancelDownload(id);
    }
    const targetDir = path.join(this.modelsRoot, item.kind, item.id);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    const manifest = this.readManifest();
    delete manifest[id];
    this.writeManifest(manifest);
    this.lastErrors.delete(id);
    return true;
  }

  private async downloadSingleFile(
    url: string,
    destPath: string,
    signal: AbortSignal,
    onBytes?: (received: number, total: number) => void,
  ): Promise<void> {
    const res = await fetchFollowingSafeRedirects(
      this.fetchFn,
      url,
      signal,
      this.allowInsecureHttp,
    );
    const total = Number(res.headers.get("content-length") || "0");
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpDest = `${destPath}.${Date.now()}.tmp`;

    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(tmpDest, buf);
      onBytes?.(buf.length, total || buf.length);
      fs.renameSync(tmpDest, destPath);
      return;
    }

    let received = 0;
    let lastEmit = 0;
    const nodeStream = Readable.fromWeb(res.body as any);
    nodeStream.on("data", (chunk: Buffer) => {
      received += chunk.length;
      const now = Date.now();
      if (now - lastEmit >= 120) {
        lastEmit = now;
        onBytes?.(received, total);
      }
    });

    const out = fs.createWriteStream(tmpDest);
    try {
      await pipeline(nodeStream, out, { signal });
      onBytes?.(received, total || received);
      fs.renameSync(tmpDest, destPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
      } catch {}
      throw err;
    }
  }

  private buildState(
    item: SkydiveLocalModelCatalogItem,
    manifest: ManifestFile,
  ): SkydiveModelInstallState {
    const rec = manifest[item.id];
    const dirOnDisk =
      rec && fs.existsSync(rec.installPath)
        ? rec.installPath
        : path.join(this.modelsRoot, item.kind, item.id);
    const installed = fs.existsSync(dirOnDisk);
    const active = this.activeDownloads.get(item.id);
    return {
      ...item,
      installed,
      installPath: installed ? dirOnDisk : undefined,
      installedBytes: installed
        ? rec?.installedBytes || computeDirSize(dirOnDisk)
        : undefined,
      downloading: Boolean(active),
      extracting: Boolean(active?.extracting),
      percent: active ? active.percent : installed ? 100 : 0,
      bytesDownloaded: active?.bytesDownloaded ?? 0,
      totalBytes: active?.totalBytes ?? item.approxSizeMb * 1024 * 1024,
      error: this.lastErrors.get(item.id),
    };
  }

  private readManifest(): ManifestFile {
    try {
      if (!fs.existsSync(this.manifestPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.manifestPath, "utf8"));
      return parsed && typeof parsed === "object" ? (parsed as ManifestFile) : {};
    } catch {
      return {};
    }
  }

  private writeManifest(manifest: ManifestFile): void {
    fs.mkdirSync(this.modelsRoot, { recursive: true });
    const tmp = `${this.manifestPath}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), "utf8");
    fs.renameSync(tmp, this.manifestPath);
  }
}
