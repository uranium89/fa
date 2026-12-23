import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, getKeybindings, Text, type TUI } from "@earendil-works/pi-tui";
import { readFaVersion } from "../config/version.js";

type HeaderTheme = Pick<Theme, "bold" | "fg">;

export interface FaHeaderOptions {
  version?: string;
  expanded?: boolean;
}

function formatKey(key: string): string {
  return key
    .split("/")
    .map((combo) =>
      combo
        .split("+")
        .map((part) => (process.platform === "darwin" && part.toLowerCase() === "alt" ? "option" : part))
        .join("+"),
    )
    .join("/");
}

function resolveKeyLabel(binding: string, fallback: string): string {
  try {
    const keys = getKeybindings().getKeys(binding as never);
    if (keys.length > 0) {
      return formatKey(keys.join("/"));
    }
  } catch {
    // Fall back to defaults when keybindings registry has not been populated
  }
  return formatKey(fallback);
}

function formatHint(theme: HeaderTheme, key: string, description: string): string {
  return `${theme.fg("dim", key)}${theme.fg("muted", ` ${description}`)}`;
}

/** Build the formatted Fa startup header string for compact or expanded display. */
export function formatFaHeaderText(theme: HeaderTheme, options: FaHeaderOptions = {}): string {
  const version = options.version ?? readFaVersion();
  const expanded = options.expanded === true;

  const interruptKey = resolveKeyLabel("app.interrupt", "escape");
  const clearKey = resolveKeyLabel("app.clear", "ctrl+c");
  const exitKey = resolveKeyLabel("app.exit", "ctrl+d");
  const expandKey = resolveKeyLabel("app.tools.expand", "ctrl+o");
  const modelSelectKey = resolveKeyLabel("app.model.select", "ctrl+l");
  const modelCycleKey = resolveKeyLabel("app.model.cycleForward", "ctrl+p");

  const title = `${theme.bold(theme.fg("accent", "Fa"))} ${theme.fg("dim", `v${version}`)}`;
  const onboarding = theme.fg(
    "dim",
    "Fa follows the astack workflow by default with FPT AI Factory support. Use /grill-me, /phase, or /strict.",
  );

  if (expanded) {
    const expandedHints = [
      formatHint(theme, interruptKey, "to interrupt"),
      formatHint(theme, clearKey, "to clear"),
      formatHint(theme, `${clearKey} twice`, "to exit"),
      formatHint(theme, exitKey, "to exit (empty)"),
      formatHint(theme, modelCycleKey, "to cycle models"),
      formatHint(theme, modelSelectKey, "to select model"),
      formatHint(theme, expandKey, "to collapse startup help"),
      formatHint(
        theme,
        "/",
        "for commands (/grill-me, /debug, /refactor, /review, /phase, /gate, /scope, /strict, /gitops, /hallmark)",
      ),
      formatHint(theme, "!", "to run bash"),
    ].join("\n");

    return `${title}\n${expandedHints}\n\n${onboarding}`;
  }

  const compactHints = [
    formatHint(theme, interruptKey, "interrupt"),
    formatHint(theme, `${clearKey}/${exitKey}`, "clear/exit"),
    formatHint(theme, "/", "commands"),
    formatHint(theme, "!", "bash"),
    formatHint(theme, expandKey, "more"),
  ].join(theme.fg("muted", " · "));

  const expandPrompt = theme.fg("dim", `Press ${expandKey} to show full startup help.`);
  return `${title}\n${compactHints}\n${expandPrompt}\n\n${onboarding}`;
}

/**
 * Custom Fa startup header component supporting theme invalidation and Ctrl+O expand/collapse.
 */
export class FaHeaderComponent extends Text {
  private readonly headerTheme: HeaderTheme;
  private readonly version: string;
  private expanded = false;
  private stale = true;

  constructor(theme: HeaderTheme, version = readFaVersion()) {
    super("", 1, 0);
    this.headerTheme = theme;
    this.version = version;
  }

  setExpanded(expanded: boolean): void {
    if (this.expanded === expanded) return;
    this.expanded = expanded;
    this.invalidate();
  }

  override invalidate(): void {
    super.invalidate();
    this.stale = true;
  }

  override render(width: number): readonly string[] {
    if (this.stale) {
      this.stale = false;
      this.setText(formatFaHeaderText(this.headerTheme, { version: this.version, expanded: this.expanded }));
    }
    return super.render(width);
  }
}

/** Create the header component factory accepted by ctx.ui.setHeader(). */
export function createFaHeaderFactory(
  version = readFaVersion(),
): (_tui: TUI, theme: Theme) => Component & { setExpanded(expanded: boolean): void } {
  return (_tui, theme) => new FaHeaderComponent(theme, version);
}
