import type { NotchChatAttachment } from "../../../../electron/constdive/types";

export const MAX_NOTCH_ATTACHMENTS = 5;
const MAX_INLINE_TEXT_CHARS = 48_000;

export function formatCompactFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

function classifyAttachment(file: File): NotchChatAttachment["type"] {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const mime = (file.type || "").toLowerCase();

  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "avif", "ico"].includes(ext)) {
    return "image";
  }
  if (mime.startsWith("video/") || ["mp4", "webm", "mov", "mkv", "avi"].includes(ext)) {
    return "video";
  }
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "aac", "flac"].includes(ext)) {
    return "audio";
  }
  if (mime === "application/pdf" || ext === "pdf") {
    return "pdf";
  }
  if (["pptx", "ppt", "odp"].includes(ext)) {
    return "presentation";
  }
  if (["xlsx", "xls", "ods"].includes(ext)) {
    return "spreadsheet";
  }
  if (["md", "markdown"].includes(ext)) {
    return "markdown";
  }
  if (
    [
      "ts", "tsx", "js", "jsx", "json", "py", "rs", "go", "cpp", "c", "h", "hpp",
      "cs", "css", "html", "sh", "bash", "zsh", "sql", "yaml", "yml", "xml",
      "toml", "env", "ini",
    ].includes(ext)
  ) {
    return "code";
  }
  if (["txt", "doc", "docx", "csv", "tsv", "rtf", "log", "odt"].includes(ext)) {
    return "document";
  }
  return "other";
}

export async function parseNotchAttachments(
  files: FileList | File[],
  conversationId?: string,
): Promise<NotchChatAttachment[]> {
  const list = Array.from(files).slice(0, MAX_NOTCH_ATTACHMENTS);
  const out: NotchChatAttachment[] = [];

  for (const file of list) {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const type = classifyAttachment(file);
    let filePath =
      window.electron && typeof window.electron.getPathForFile === "function"
        ? window.electron.getPathForFile(file)
        : (file as any).path || "";

    const isMedia = type === "image" || type === "video" || type === "audio";
    const url = isMedia ? URL.createObjectURL(file) : undefined;
    const base64 =
      type === "image" || type === "pdf" || file.size < 8 * 1024 * 1024
        ? await readAsDataUrl(file)
        : undefined;

    if (!filePath && base64 && window.electron?.saveAttachment) {
      try {
        const saved = await window.electron.saveAttachment({
          conversationId,
          name: file.name,
          base64,
        });
        if (saved?.success && saved.path) {
          filePath = saved.path;
        }
      } catch {}
    }

    let textContent: string | undefined;
    let pages: number | undefined;
    const isPlainText =
      type === "markdown" ||
      type === "code" ||
      (type === "document" && !["docx", "doc", "rtf", "odt"].includes(ext));

    if (isPlainText && file.size <= 512 * 1024) {
      try {
        const txt = await file.text();
        textContent = txt.slice(0, MAX_INLINE_TEXT_CHARS);
      } catch {}
    } else if (
      (type === "pdf" ||
        type === "presentation" ||
        type === "spreadsheet" ||
        (type === "document" && ["docx", "doc", "rtf", "odt"].includes(ext))) &&
      window.electron?.extractDocumentText &&
      (filePath || base64)
    ) {
      try {
        const extracted = await window.electron.extractDocumentText({
          filePath: filePath || undefined,
          bufferBase64: !filePath ? base64 : undefined,
          filename: file.name,
        });
        if (extracted?.success && extracted.text) {
          textContent = extracted.text.slice(0, MAX_INLINE_TEXT_CHARS);
          pages = extracted.pages;
        }
      } catch {}
    }

    out.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      size: file.size,
      type,
      url,
      base64: type === "image" ? base64 : undefined,
      path: filePath || undefined,
      textContent,
      pages,
    });
  }

  return out;
}
