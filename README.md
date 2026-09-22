# Plain IDE

A read-only, VS Code-style project reader for [ChatOSS](https://chatoss.ai). Open a folder, browse the tree, and **read** your code — nothing else.

No editing. No extensions. No AI. Just your code, the way you left it.

## Features

- **Explorer** — open any project folder and browse a familiar file tree. A "noise" toggle hides `.git`, `node_modules`, `dist`, and friends. The tree refresh-watches the folder on disk.
- **Read-only editor** — syntax highlighting for ~22 languages (JavaScript/TypeScript, Python, Rust, Go, Java/Kotlin, C/C++, C#, Swift, Dart, PHP, Ruby, Shell, HTML, CSS, Markdown, JSON, YAML, TOML/INI, SQL, Lua, diff), line numbers, word wrap (⌥Z), and image previews for assets.
- **Tabs & breadcrumbs** — keep several files open side by side with a status bar showing language, size, and line count.
- **Quick open** — ⌘P jumps to any file with fuzzy matching over an indexed file list.
- **Project search** — ⌘⇧F searches the whole folder (the host's native grep) with results grouped per file; click a hit to jump straight to the line.
- **Find in file** — ⌘F with match counts and next/previous navigation.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| ⌘P | Quick open a file |
| ⌘⇧F | Search across the project |
| ⌘F | Find in the current file |
| ⌘B | Toggle the sidebar |
| ⌥Z | Toggle word wrap |
| ⌘⇧E | Focus the Explorer |

## Install

1. Download `plain-ide-v1.0.0.aip` from the [latest release](../../releases/latest).
2. Drop it onto the **Apps** window in ChatOSS (or any `.aip` accept target).
3. Find **Plain IDE** in your dock.

ChatOSS updates apps from the `.aip` asset attached to the latest GitHub release, so keep the download in Releases.

## Permissions

Plain IDE asks for exactly two capabilities, and only when needed:

- **File access** (`fileAccess`) — prompts once, the first time you open a folder. The app only ever *reads*: listing directories, reading file contents, and watching the folder for changes. It never writes to your disk.
- **Clipboard write** (`clipboardWrite`) — powers "copy path" and "copy file contents". No prompts.

There is no network access, no telemetry, and no remote code. Everything runs locally inside the ChatOSS sandbox.

## Notes

- Files larger than 8 MB, or non-text (binary) files, show a clear notice instead of content.
- Very large text files render progressively, with a "load remaining lines" control past 150k lines.
- Plain IDE is built as an ordinary ChatOSS app: plain HTML/CSS/JS in a folder, served from a sandboxed iframe.

Built with [ChatOSS](https://chatoss.ai).
