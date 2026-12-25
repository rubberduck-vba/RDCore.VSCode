# RDCore.VSCode
<sup>_Ce document est disponible en [français](./README.fr.md)_</sup>

![VIVAT CUCUMIS](./assets/vivat-cucumis-stonecore.png)
<h6 align='center'>V I V A T ❤️ C U C U M I S ™</h6>
<p align='center'><small><a href='https://rubberduckvba.ca'>rubberduckvba.ca</a></small></p>
<hr/>

## Overview

This repository holds **RDCore for VS Code**, the extension that brings the language server and the debug adapter of an [RDCore](https://github.com/rubberduck-vba/RDCore) platform into Visual Studio Code.

The extension is a plain client of the platform: it speaks the standard Language Server Protocol 3.17 and Debug Adapter Protocol to a platform you install yourself, and what it shows comes from the platform. It sits between RDCore's shell (`rdc`), which runs code at a prompt, and the [HexIDE add-in](https://github.com/rubberduck-vba/RDCore.HexIDE), which adds features specific to its host.

The platform itself, the RD-VBA runtime included, lives in the [RDCore](https://github.com/rubberduck-vba/RDCore) repository and runs as separate processes.

[![Build and Test](https://github.com/rubberduck-vba/RDCore.VSCode/actions/workflows/build.yml/badge.svg)](https://github.com/rubberduck-vba/RDCore.VSCode/actions/workflows/build.yml)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/rubberduck-vba/RDCore.VSCode/badges/coverage.json)](https://github.com/rubberduck-vba/RDCore.VSCode/actions/workflows/build.yml)

### What you get

The language server serves the modules of RD-VBA and VB6 projects: `.bas`, `.cls`, `.frm`, `.ctl`, `.pag`, `.dob`, `.doccls` and `.rdform`. It also serves VBScript scripts (`.vbs`), which open as VBScript.

| Area | What VS Code shows |
|---|---|
| Editing | Completion, signature help, hover, inlay hints, formatting, folding, linked editing of a local name |
| Navigation | Go to Definition, Declaration and Implementation, Find References, document and workspace symbols, call and type hierarchy |
| Analysis | Diagnostics with code actions (quick fixes and refactorings), code lenses, semantic highlighting |
| Refactoring | Rename by binding, and the platform's refactorings as code actions |
| Debugging | Running or debugging the workspace's program, breakpoints and conditional breakpoints, stepping, inline values, the debug console |
| Assistant tools | RDCore's tools for an assistant in agent mode, such as GitHub Copilot: diagnostics, symbols, definitions, references, fixes and rename |

Highlighting comes from the language server's semantic tokens. Under them, a small TextMate grammar marks strings and comments and nothing else: it colours them before the server answers, and tells VS Code not to pair a quote, a parenthesis or a bracket typed inside one.

## Installation

The extension is published as **alpha** [prereleases](https://github.com/rubberduck-vba/RDCore.VSCode/releases), for evaluation.

### Requirements

- **An RDCore platform:** a release from [RDCore's releases](https://github.com/rubberduck-vba/RDCore/releases), such as [v0.2.5-alpha](https://github.com/rubberduck-vba/RDCore/releases/tag/v0.2.5-alpha) or later, or a platform you built from source. With an earlier release, VS Code can start without completion, hover, semantic highlighting and the server's other features. RDCore's [getting started](https://rubberduck-vba.github.io/RDCore/getting-started.html) page says how to get one.
- **The .NET runtime that platform needs:** [.NET 11](https://dotnet.microsoft.com/download/dotnet/11.0) for v0.2.5-alpha.
- **Visual Studio Code** 1.146 or later.

### Installing

Download the extension's `.vsix` file, `rdcore-vscode.vsix`, from the [releases](https://github.com/rubberduck-vba/RDCore.VSCode/releases). `SHA256SUMS` beside it lets you check the download. Every release uses the same file names, so download into an empty folder.

Then, in VS Code, run **Extensions: Install from VSIX...** from the Command Palette and pick the file, or run this in the folder you downloaded it to:

```powershell
code --install-extension rdcore-vscode.vsix
```

VS Code shows the extension's version without the release's suffix: `0.1.1` for `0.1.1-alpha`. [Building from source](#building-from-source) says how to make the `.vsix` yourself.

## Settings

| Setting | Value |
|---|---|
| `rdcore.platformRoot` | The platform root: the folder of the platform's `rdcore.json` manifest. Required. |
| `rdcore.trace.server` | `off` (the default), `messages` or `verbose`: traces the protocol in the **RDCore** output channel. |

The platform root is the folder of an extracted release archive, a version that `rdc install` installed (`RDCore/Platform/versions/<version>/` in your local application data folder), or the `artifacts/rdcore-dev` folder of a platform you built:

```json
{
  "rdcore.platformRoot": "C:\\Dev\\RDCore\\artifacts\\rdcore-dev"
}
```

When the setting is missing, or the folder is not a platform, the extension says so, with a button that opens the setting. A change to the setting restarts the language server, and the **RDCore: Restart the Language Server** command restarts it at any time.

The platform's own settings are in VS Code's settings too, under **RDCore**, in categories: Server, Formatting, Analysis, Inlay hints, and Diagnostics for the diagnostics extension. A change applies at once, without a restart, and the platform reads only what you set: a setting you leave alone keeps the platform's value. A folder's settings take precedence over the workspace's, which take precedence over yours. The quick fixes that turn a diagnostic off add its code to `rdcore.analysis.disabledDiagnostics`, in your settings or in the workspace's.

For VBA and VBScript the extension also sets defaults for some of VS Code's own settings:

| Setting | Default for VBA and VBScript | What it does |
|---|---|---|
| `editor.formatOnType` | `true` | Enter reaches the language server, which formats as you type. |
| `editor.autoClosingOvertype` | `always` | Typing a closing quote, parenthesis or bracket moves past the one that is there, whoever typed it. |
| `editor.autoClosingDelete` | `always` | Backspace in an empty pair deletes both characters, whoever typed them. |
| `editor.quickSuggestions` | `offWhenInlineCompletions` in code, comments and strings (VS Code's own default for code) | Suggestions open while you type, in comments too, where annotations are completed. |
| `files.autoGuessEncoding`, `files.candidateGuessEncodings` | `true`, and `utf8` then `windows1252` | VS Code guesses from the first 64 KB whether a module is UTF-8 or Windows-1252 (what the Visual Basic 6.0 IDE and Excel write in Western languages), and saves it in the encoding it opened it in. A module with no accented letters opens as UTF-8. |

These defaults take precedence over the same settings set for all languages. To change one, set it for the language in your settings:

```json
{
  "[vba]": { "editor.formatOnType": false },
  "[vbscript]": { "editor.formatOnType": false }
}
```

If your files are in another encoding, `files.encoding` alone no longer decides for them, because the guess wins over it. When your settings choose another encoding, the extension tells you so and offers to keep it. To do it yourself, set `files.autoGuessEncoding` to `false` for `[vba]` and `[vbscript]`, then close and reopen the files that are open.

## Opening a workspace

Open the folder of an RDCore project: the folder that has the `.rdproj` file. The extension starts when the folder or a folder under it has one, or when you open a module. It opens the folder of the first `.rdproj` it finds, in the opened folder or up to four folders below it, as the platform's workspace.

A module you open from outside the folder, and an untitled file whose language is VBA or VBScript, are served too, each as a project of its own: they get the findings, the completion and the other features a module of the project gets, with RDCore [v0.3.3-alpha](https://github.com/rubberduck-vba/RDCore/releases/tag/v0.3.3-alpha) or later.

The extension opens `.bas` and `.cls` files as VBA and `.vbs` files as VBScript (`files.associations`), because VS Code's own Visual Basic and TeX languages also claim them. Another extension can claim a module's file extension too, and the module then opens in that extension's language. The language server still serves it, by its file, and the other extension's features apply to it as well. To open it as VBA, pick **VBA** from the language indicator in the status bar, or add the association to your settings:

```json
{
  "files.associations": { "*.bas": "vba" }
}
```

A class or form module opens with its header folded: its `VERSION` line, its designer block and its leading `Attribute` lines. VS Code shows the header's first line followed by "…". The extension sets `editor.foldingImportsByDefault` for VBA; set it to `false` in your settings to open modules unfolded.

## Debugging

Press F5. With no `launch.json`, the extension runs the program from its entry point: `Main`, in the one standard module that declares it. To choose another, add a configuration of type `rdcore` (the **RDCore: Launch** snippets):

```json
{
  "type": "rdcore",
  "request": "launch",
  "name": "Run the program (RDCore)",
  "module": "Program",
  "entryPoint": "Main"
}
```

| Attribute | Meaning |
|---|---|
| `module` | The module that has the entry point. Without it, the one standard module that declares the entry point. |
| `entryPoint` | The procedure the program starts with: `Main` by default. |
| `program` | The module file the program starts in. Without it, the workspace's modules. |
| `noDebug` | Runs the program without debugging it. |

With no folder open, F5 runs the file in the editor as a project of its own, from its entry point. Save a new file first: a run reads the file.

An `attach` configuration (**RDCore: Attach**) brings the platform up for the workspace without running a program, and the debug console runs statements as at a prompt.

## Assistant tools (MCP)

The extension gives VS Code an MCP server named **RDCore**: the platform's `rdc mcp`, on the folder of the workspace's `.rdproj`. An assistant in agent mode, such as GitHub Copilot, can then ask RDCore for the workspace's diagnostics, symbols, definitions and references, a module's outline and a name's description, and list, preview and apply fixes and renames. It needs RDCore [v0.2.11-alpha](https://github.com/rubberduck-vba/RDCore/releases/tag/v0.2.11-alpha) or later and the `rdcore.platformRoot` setting. Without a project or a platform root, the extension gives no server.

The tools appear in the chat's tools picker (**Configure Tools...**), under **RDCore**: clear its box to turn them off, and tick it to turn them back on. **MCP: List Servers** shows the server and starts, stops or restarts it. A fix or a rename that the assistant applies is written to the workspace's files.

In a workspace without the extension, a `.vscode/mcp.json` file gives VS Code the same server. It names the platform's `rdc`, in the platform root: `rdc.exe` on Windows, `rdc` elsewhere.

```json
{
  "servers": {
    "rdcore": {
      "type": "stdio",
      "command": "C:\\Dev\\RDCore\\artifacts\\rdcore-dev\\rdc.exe",
      "args": ["mcp", "--workspace", "${workspaceFolder}"]
    }
  }
}
```

## Building from source

From the repository root, with Node.js and npm:

```powershell
npm install
npm run package
```

`npm run package` checks the types, bundles the extension and writes `rdcore-vscode-<version>.vsix` with `vsce package`.

- `npm run build` bundles the extension into `dist/`, and `npm run watch` keeps doing it.
- F5 in this repository starts an Extension Development Host on `samples/hello`, a small project to try the extension on.
- `npm run smoke` starts the language server and the debug adapter of a platform with the extension's own launch code, sends each its `initialize` request, and prints what they answer. It checks completion and hover in the sample: a member of its class, a member of the standard library's `Debug` object, a variable and `CStr`. It then runs the sample program to a conditional breakpoint. It takes `--platform-root <folder>` (or `RDCORE_SMOKE_PLATFORM_ROOT`) and `--workspace <folder>`. The build workflow runs it on Linux against the latest RDCore release.
- `npm run mcp-check` starts the platform's MCP server with the extension's own launch code, on a copy of a workspace, and checks its answers over standard input and output: `initialize`, the list of tools, and calls of `outline`, `find_symbol`, `definition`, `references`, `describe_at`, `get_diagnostics`, `list_fixes`, `preview_fix` and `rename`, whose edit it checks in the copy. A call the server answers with "still loading" is made again, and no call starts once 5 minutes have gone by since the first: the check then fails, saying the workspace was still loading. It takes the same options as `npm run smoke`.

### Releasing

Each release's `.vsix` and `SHA256SUMS` are built from its `v*` tag by the repository's release workflow (`.github/workflows/release.yml`), which also attests the build provenance of the `.vsix`: nobody packages a release by hand.

A release is made in one of two ways. Push the `v*` tag, and the workflow attaches the `.vsix` and `SHA256SUMS` to a draft release it creates, which a maintainer then publishes. Or create the release with its notes on the **Releases** page and publish it, which makes the tag, and the workflow attaches them to that release, leaving its title and notes as they are.

### How it starts the platform

- **Language server:** the executable that the manifest names as `langService`, under the platform root, started in its own folder with `--pipe-name <name> --workspace <folder URI> --client-process-id <pid>`, and `RDCORE_PLATFORM_ROOT` set to the platform root. The server listens on the pipe and the extension connects to it: `\\.\pipe\<name>` on Windows, a Unix domain socket in the temporary folder elsewhere.
- **Debug adapter:** the same executable, with `--dap --workspace <folder URI>`, speaking DAP over its standard input and output. With no folder open, it is started with `--dap` alone, and runs the file a launch names as `program`.
- **MCP server:** the executable that the manifest names as `hostService` (`rdc`), under the platform root, started in its own folder with `mcp --workspace <folder>` and `RDCORE_PLATFORM_ROOT` set to the platform root, speaking MCP over its standard input and output.

## See also

- [Getting started with RDCore](https://rubberduck-vba.github.io/RDCore/getting-started.html): getting a platform, in the RDCore documentation
- [RDCore](https://github.com/rubberduck-vba/RDCore): the platform, its runtime and its language server
- [RDCore.HexIDE](https://github.com/rubberduck-vba/RDCore.HexIDE): the add-in that brings RDCore into HexIDE
- [Code of Conduct](https://github.com/rubberduck-vba/RDCore/blob/main/CODE_OF_CONDUCT.md)
- [Contributing](https://github.com/rubberduck-vba/RDCore/blob/main/CONTRIBUTING.md): open to individuals under the [RDCore CLA](https://github.com/rubberduck-vba/RDCore/blob/main/CLA.md), one signature for every RDCore repository; corporate contributions are planned

> [!IMPORTANT]
> **License:** RDCore.VSCode is licensed under the GNU General Public License, version 3 or any later version ([LICENSE-GPLv3.md](LICENSE-GPLv3.md)). The license file reproduces the official text, in English. A French version of the license is available on request. What you build with RDCore is yours (see [RDCore's NOTICE](https://github.com/rubberduck-vba/RDCore/blob/main/NOTICE.md)).

<hr/>
<p align='center'><img alt='Logo™ 9562-7303 Québec inc.' src='./assets/ducky.png' style='width:200px; align:center;' /></p>
<h6 align='center'>V I V A T ❤️ C U C U M I S ™</h6>
<p align='center' style='font-size:8pt;'>
<small>© Copyright <strong>9562-7303 Québec inc.</strong> (2026)<br/><em>Seul, &quot;Rubberduck&quot; est utilisé pour fins de référence au projet open-source legacy <strong>utilisé publiquement ainsi depuis 2015</strong> et sans lien ni affiliation avec tout tiers détenteur d'une marque semblable dans quelque juridiction que ce soit.<br/>&quot;Rubberduck VBA&quot;, &quot;RDCore&quot; et &quot;VIVAT CUCUMIS&quot; sont des marques de commerce revendiquées par 9562-7303 Québec inc. (en attente); Toutes les marques appartiennent à leur détenteur respectif.<br/>RDCore.VSCode n'est pas un produit de Microsoft et n'est pas affilié à Microsoft, ni directement, ni indirectement.</em><br/><br/><em>If used alone, &quot;Rubberduck&quot; is used as a reference to the legacy open-source project <strong>the same way it has been used publicly since 2015</strong> and without any links or affiliation with any third-party trademark holders of a similar trademark in any jurisdiction.<br/>&quot;Rubberduck VBA&quot;, &quot;RDCore&quot; and &quot;VIVAT CUCUMIS&quot; are trademarks claimed by 9562-7303 Québec inc. (pending). All trademarks belong to their respective owners.<br/>RDCore.VSCode is not a Microsoft product and is not affiliated with Microsoft, directly or indirectly.</em></small>
</p>
