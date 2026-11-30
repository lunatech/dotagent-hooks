/**
 * Copy code or transcript blocks from the current oh-my-pi session.
 *
 * Commands:
 *   /copy-code       Open the picker
 *   /copy-code code  Copy the most recent fenced code block
 *   /copy-code block Copy the most recent assistant message
 */
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Keybindings = { matches(data: string, action: string): boolean };
type ExtensionCommandContext = {
  sessionManager: { getBranch(): unknown[] };
  ui: {
    notify(message: string, level?: "info" | "warning" | "error"): Promise<void>;
    custom(handler: (...args: any[]) => any, options: any): Promise<void>;
  };
};

type Target = {
  id: string;
  label: string;
  hint: string;
  content: string;
  preview: string;
  language?: string;
};

const OPEN_FENCE = /^```([^\n]*)$/;
const CLOSE_FENCE = /^```/;
const UNSAFE_CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

function sanitizeDisplay(text: string): string {
  return stripTerminalSequences(text).replace(UNSAFE_CONTROL, "").replaceAll("\t", "   ");
}

function padding(width: number): string {
  return " ".repeat(Math.max(0, width));
}

function assistantText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const value = message as { role?: unknown; content?: unknown };
  if (value.role !== "assistant" || !Array.isArray(value.content)) return "";
  return value.content
    .filter((part): part is { type: "text"; text: string } => {
      return (
        !!part &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string"
      );
    })
    .map((part) => part.text)
    .join("")
    .trim();
}

function codeBlocks(text: string): Target[] {
  const lines = text.split("\n");
  const targets: Target[] = [];
  for (let index = 0; index < lines.length; index++) {
    const opening = OPEN_FENCE.exec(lines[index]!);
    if (!opening) continue;
    const end = lines.slice(index + 1).findIndex((line) => CLOSE_FENCE.test(line));
    if (end < 0) continue;
    const close = index + 1 + end;
    const content = lines.slice(index + 1, close).join("\n");
    const language = opening[1]!.trim() || undefined;
    targets.push({
      id: `code:${targets.length}`,
      label: language ? `Code block (${language})` : "Code block",
      hint: `${Math.max(1, content.split("\n").length)} lines`,
      content,
      preview: content,
      language,
    });
    index = close;
  }
  return targets;
}

function collectTargets(ctx: ExtensionCommandContext): Target[] {
  const targets: Target[] = [];
  const branch = ctx.sessionManager.getBranch() as Array<{ type?: unknown; message?: unknown }>;
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index]!;
    if (entry.type !== "message") continue;
    const text = assistantText(entry.message);
    if (!text) continue;
    const blocks = codeBlocks(text);
    targets.push({
      id: `message:${index}:block`,
      label: "Assistant block",
      hint: `${Math.max(1, text.split("\n").length)} lines`,
      content: text,
      preview: text,
    });
    for (const block of blocks.reverse()) {
      targets.push({ ...block, id: `message:${index}:${block.id}` });
    }
    if (targets.length >= 50) break;
  }
  return targets.slice(0, 50);
}

class CopyPicker {
  #cursor = 0;
  #preview = "";

  readonly targets: Target[];
  readonly onCopy: (target: Target) => void;
  readonly onCancel: () => void;
  readonly keybindings: Keybindings;

  constructor(targets: Target[], onCopy: (target: Target) => void, onCancel: () => void, keybindings: Keybindings) {
    this.targets = targets;
    this.onCopy = onCopy;
    this.onCancel = onCancel;
    this.keybindings = keybindings;
  }

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel") || matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      this.onCancel();
      return;
    }
    if (this.keybindings.matches(data, "tui.select.up") || matchesKey(data, "up") || matchesKey(data, "k")) {
      this.#cursor = this.#cursor === 0 ? this.targets.length - 1 : this.#cursor - 1;
    } else if (this.keybindings.matches(data, "tui.select.down") || matchesKey(data, "down") || matchesKey(data, "j")) {
      this.#cursor = (this.#cursor + 1) % this.targets.length;
    } else if (this.keybindings.matches(data, "tui.select.confirm") || matchesKey(data, "enter") || matchesKey(data, "return")) {
      this.onCopy(this.targets[this.#cursor]!);
    }
  }

  render(width: number): readonly string[] {
    // Six chrome rows: borders, divider, preview heading, divider, and footer.
    // Match the overlay's 80% height cap so the footer remains visible.
    const terminalRows = process.stdout.rows || 24;
    const maxComponentRows = Math.max(7, Math.floor(terminalRows * 0.8));
    const inner = Math.max(1, width - 4);
    const maxTargetRows = Math.max(1, maxComponentRows - 7);
    const rows = Math.max(1, Math.min(this.targets.length, 6, maxTargetRows));
    const previewRows = Math.max(1, maxComponentRows - rows - 6);
    const start = Math.max(0, Math.min(this.#cursor - Math.floor(rows / 2), this.targets.length - rows));
    const frame = (content: string): string => {
      const clipped = truncateToWidth(sanitizeDisplay(content), inner);
      return `│ ${clipped}${padding(inner - visibleWidth(clipped))} │`;
    };
    const horizontal = `├${"─".repeat(Math.max(0, inner + 2))}┤`;
    const top = `┌─ Copy code/block ${"─".repeat(Math.max(0, inner - visibleWidth("─ Copy code/block ")))}┐`;
    const output = [truncateToWidth(top, width)];

    for (let row = 0; row < rows; row++) {
      const target = this.targets[start + row];
      if (!target) {
        output.push(frame(""));
        continue;
      }
      const selected = start + row === this.#cursor;
      const prefix = selected ? "❯ " : "  ";
      const hintWidth = visibleWidth(target.hint) + 2;
      const label = truncateToWidth(target.label, Math.max(1, inner - visibleWidth(prefix) - hintWidth));
      const gap = Math.max(1, inner - visibleWidth(prefix) - visibleWidth(label) - visibleWidth(target.hint));
      const line = prefix + label + padding(gap) + target.hint;
      output.push(frame(line));
    }

    output.push(horizontal);
    output.push(frame("Preview"));
    this.#preview = targetPreview(this.targets[this.#cursor]!);
    const preview = this.#preview.split("\n");
    for (let row = 0; row < previewRows; row++) {
      output.push(frame(preview[row] ?? ""));
    }
    output.push(horizontal);
    output.push(frame("↑↓/j k move · Enter copy · Esc close"));
    output.push(`└${"─".repeat(Math.max(0, inner + 2))}┘`);
    return output;
  }

  invalidate(): void {
    this.#preview = "";
  }
}

function targetPreview(target: Target): string {
  return target.language ? `${target.language}\n\n${target.preview}` : target.preview;
}

async function copyLatest(targets: Target[], kind: "code" | "block", ctx: ExtensionCommandContext): Promise<void> {
  const target =
    kind === "code"
      ? targets.find((candidate) => candidate.id.includes(":code:"))
      : targets.find((candidate) => candidate.id.endsWith(":block"));
  if (!target) {
    ctx.ui.notify(`No ${kind === "code" ? "code block" : "assistant block"} found.`, "warning");
    return;
  }
  await copyToClipboard(target.content);
  ctx.ui.notify(`Copied ${kind === "code" ? "code block" : "assistant block"} to clipboard.`, "info");
}

export default function copyCodeExtension(pi: {
  registerCommand(
    name: string,
    options: {
      description: string;
      allowArgs: boolean;
      handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
    },
  ): void;
}): void {
  pi.registerCommand("copy-code", {
    description: "Pick and copy a code block from the conversation",
    allowArgs: true,
    handler: async (args, ctx) => {
      const targets = collectTargets(ctx);
      if (targets.length === 0) {
        ctx.ui.notify("No assistant messages or fenced code blocks found.", "warning");
        return;
      }
      const mode = args.trim().toLowerCase();
      if (mode === "code" || mode === "block") {
        await copyLatest(targets, mode, ctx);
        return;
      }
      await ctx.ui.custom(
        (tui, _theme, _keybindings, done) => {
          const picker = new CopyPicker(
            targets,
            (target) => {
              void copyToClipboard(target.content)
                .then(() => ctx.ui.notify(`Copied ${target.label.toLowerCase()} to clipboard.`, "info"))
                .catch((error) => ctx.ui.notify(`Copy failed: ${String(error)}`, "error"))
                .finally(() => done(undefined));
            },
            () => done(undefined),
            _keybindings,
          );
          return {
            render: (width: number) => picker.render(width),
            invalidate: () => picker.invalidate(),
            handleInput: (data: string) => {
              picker.handleInput(data);
              tui.requestRender();
            },
          };
        },
        { overlay: true, overlayOptions: { anchor: "center", width: "80%", maxHeight: "80%", margin: 1 } },
      );
    },
  });
}
