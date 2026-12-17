import type { FileMutationRecord, TodoItem, TraceStep } from "../vite-env";

const FILE_TOOLS = new Set([
  "write",
  "writefile",
  "writetofile",
  "edit",
  "editfile",
  "replaceinfile",
  "replacefilecontent",
  "applypatch",
  "patch",
  "mkdir",
  "makedir",
  "createdirectory",
]);

export function parseTodoItems(value: unknown): TodoItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: TodoItem[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return undefined;
    const rec = raw as Record<string, unknown>;
    const content = rec.content ?? rec.task ?? rec.text ?? rec.title;
    const status = (rec.status ?? "pending") as TodoItem["status"];
    if (
      typeof content !== "string" ||
      !content.trim() ||
      !["pending", "in_progress", "completed"].includes(status)
    ) {
      return undefined;
    }
    items.push({
      content: content.trim(),
      status,
      ...(typeof rec.id === "string" ? { id: rec.id } : {}),
      ...(typeof rec.phase === "string" && rec.phase ? { phase: rec.phase } : {}),
    });
  }
  return items;
}

export function isTodoTool(name: string | undefined): boolean {
  return ["todo", "todowrite"].includes((name || "").toLowerCase().replace(/[-_]/g, ""));
}

export function latestTodoState(messages: readonly any[]): TodoItem[] | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" && message?.role !== "tool") continue;
    const canonical = parseTodoItems(message.todos);
    if (canonical) return canonical;
    const calls = message.traceSteps?.length ? message.traceSteps : message.toolCalls || [];
    for (let callIndex = calls.length - 1; callIndex >= 0; callIndex--) {
      const call = calls[callIndex];
      if (!isTodoTool(call?.name) || call.isError !== false) continue;
      const items = parseTodoItems(call.args?.todos ?? call.args?.tasks ?? call.args?.items);
      if (items) return items;
    }
  }
  return undefined;
}

export function attachFileMutation(
  steps: TraceStep[],
  record: FileMutationRecord,
  toolCallId?: string,
): TraceStep[] {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!;
    if (
      step.type !== "tool" ||
      step.mutation ||
      !FILE_TOOLS.has((step.name || "").toLowerCase().replace(/[-_]/g, ""))
    ) {
      continue;
    }
    if (toolCallId && (step.toolCallId || step.id) !== toolCallId) continue;
    return steps.map((entry, i) => (i === index ? { ...entry, mutation: record } : entry));
  }
  return steps;
}
