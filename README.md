# Plain IDE

A fast, focused, VS Code-style project editor for [ChatOSS](https://chatoss.ai). Open a folder, browse the tree, edit and save code with syntax highlighting, search across the project, and navigate without leaving the keyboard.

Plain IDE is a real editor now — not just a reader — while keeping its original promise: **your project files stay on your machine, and every write is an explicit save.**

## Highlights

- **Editing that feels native** — syntax-highlighted editing surface, line numbers, current-line highlight, word wrap, auto-indent, smart Enter, Tab / Shift+Tab indentation, line comments, unsaved-change indicators, Save / Save All / Save As, and draft recovery.
- **Explorer** — open any project folder and browse a familiar file tree with keyboard navigation, a noise toggle for `.git`, `node_modules`, `dist`, and friends, file watching, and manual refresh.
- **Tabs that behave** — preview tabs, pinned tabs, dirty dots, middle-click close, close-others / close-saved, reopen-closed, and an unsaved-changes dialog before anything is lost.
- **Command palette** — `⌘⇧P` / `Ctrl+Shift+P` runs every command from one searchable list. Type `>` in quick open to switch into command mode.
- **Quick open** — `⌘P` / `Ctrl+P` fuzzy-finds files from a background index, with recently opened files first.
- **Project search** — `⌘⇧F` / `Ctrl+Shift+F` uses the host's native grep, groups results by file, shows context lines, and supports include globs such as `*.ts, src/**`.
- **Find & replace in file** — `⌘F` / `Ctrl+F` with match counts and next/previous navigation; `⌘H` / `Ctrl+H` adds replace-one and replace-all.
- **Go to line** — `⌘G` / `Ctrl+G`, including `line:column`.
- **Status and polish** — cursor line/column, selection size, language, file size, line count, encoding, editable/read-only state, external-change warnings, recent files/folders, and adjustable editor font size.
- **Safe by construction** — no native browser dialogs, no telemetry, no remote code, no network access, and no background writes.

## Keyboard shortcuts

| macOS | Windows / Linux | Action |
| --- | --- | --- |
| ⌘P | Ctrl+P | Quick open a file |
| ⌘O | Ctrl+O | Open a single file |
| ⌘⇧P / F1 | Ctrl+Shift+P / F1 | Command palette |
| ⌘S | Ctrl+S | Save |
| ⌥⌘S | Ctrl+Alt+S | Save all |
| ⇧⌘S | Ctrl+Shift+S | Save as |
| ⌘W | Ctrl+W | Close editor |
| ⇧⌘T | Ctrl+Shift+T | Reopen closed editor |
| Ctrl+Tab / Ctrl+Shift+Tab | Ctrl+Tab / Ctrl+Shift+Tab | Next / previous editor |
| ⌘G | Ctrl+G | Go to line / column |
| ⌘F | Ctrl+F | Find in file |
| ⌘H | Ctrl+H | Replace in file |
| ⌘⇧F | Ctrl+Shift+F | Search across the project |
| ⌘/ | Ctrl+/ | Toggle line comment |
| ⌘B | Ctrl+B | Toggle sidebar |
| ⌥Z | Alt+Z | Toggle word wrap |
| ⌘⇧E | Ctrl+Shift+E | Focus the Explorer |
| Tab / Shift+Tab | Tab / Shift+Tab | Indent / outdent selection |
| Enter | Enter | New line with smart indentation |

## Install

1. Download `plain-ide-v1.0.1.aip` from the [latest release](../../releases/latest).
2. Drop it onto the **Apps** window in ChatOSS (or any `.aip` accept target).
3. Find **Plain IDE** in your dock.

ChatOSS updates apps from the `.aip` asset attached to the latest GitHub release, so keep the download in Releases.

## Permissions

Plain IDE asks for exactly two capabilities, and only when needed:

- **File access** (`fileAccess`) — prompts once, the first time you open a folder. It lists and reads files in folders you pick, watches for external changes, and writes only when you save. The app does not modify files on open, close, or exit.
- **Clipboard write** (`clipboardWrite`) — powers “copy path” and “copy file contents”. No prompts.

There is no network access, no telemetry, and no remote code. Everything runs locally inside the ChatOSS sandbox.

## Notes

- Files larger than 8 MB, or non-text (binary) files, show a clear notice instead of content. Editing is enabled for text files up to 2 MB and 100,000 lines; larger text files stay readable.
- Very large text files render progressively, with a “load remaining lines” control past 150k lines.
- Unsaved drafts are restored after a relaunch. Files are never saved automatically in the background.
- Plain IDE is built as an ordinary ChatOSS app: plain HTML/CSS/JS in a folder, served from a sandboxed iframe.

Built with [ChatOSS](https://chatoss.ai).
