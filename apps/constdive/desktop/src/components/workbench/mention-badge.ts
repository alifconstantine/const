function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderMentionBadgeHtml({
  href,
  title,
  kind,
}: {
  href: string;
  title: string;
  kind?: string;
  fileType?: string;
}): string {
  const cleanTitle = title.replace(/^[\s💬📁📄✨]+/, "").replace(/\/$/, "");
  const resolvedKind = kind || "file";
  return `<a href="${escapeHtmlAttr(href)}" class="inline-mention-badge inline-flex items-center gap-1 py-0.5 px-1.5 rounded select-none cursor-pointer text-[#262626] dark:text-[#ececec] bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 align-baseline font-sans text-[12px] mx-0.5 transition-colors no-underline" data-mention-token="true" data-mention-kind="${escapeHtmlAttr(resolvedKind)}">${escapeHtmlAttr(cleanTitle)}</a>`;
}
