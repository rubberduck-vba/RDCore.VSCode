// The launch contract of a deployed RDCore platform, restated from RDCore.SDK.Protocols (RDCoreLanguageServerLaunch, RDCoreDebugAdapterLaunch,
// PlatformRootConfinement, PlatformPipeName, SupportedLanguages), and from RDCore's rdc mcp (McpCommand), which the SDK has no launch of:
// which executable, which arguments, which environment, which pipe, and which files are modules. No VS Code API here, so the smoke and MCP
// check scripts and the tests run the very same code.

import { randomInt } from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

/** The manifest's file name, at the platform root. */
export const ManifestFileName = "rdcore.json";

/** The environment variable that names the platform root to a process of the platform. */
export const PlatformRootEnvironmentVariable = "RDCORE_PLATFORM_ROOT";

/** The switch that starts the language server's executable as a debug adapter. */
export const DebugAdapterSwitch = "--dap";

/**
 * The file extensions of the modules of a workspace, by the VS Code language a module opens in: the ModuleFileTypes of every language the
 * platform serves (SupportedLanguages.All), as package.json contributes them. RD-VBA's and VB6's are one language, vba; BASIC's modules are
 * RD-VBA's, and its own .rdc is a program of the shell, not a module; VBScript's scripts are vbscript, its language identifier.
 */
export const ModuleFileExtensions: Readonly<Record<string, readonly string[]>> = {
    vba: ["bas", "cls", "frm", "ctl", "pag", "dob", "doccls", "rdform"],
    vbscript: ["vbs"],
};

/**
 * The schemes of the documents the language server is given: a file, and a buffer the editor holds with no file behind it (untitled). A module that no
 * project lists, of either scheme, is a project of its own on the server.
 */
export const ServedSchemes: readonly string[] = ["file", "untitled"];

/** A document as the editor has it: the scheme and the path of its URI, and its language. */
export interface EditorDocument {
    readonly scheme: string;
    readonly path: string;
    readonly languageId: string;
}

/** A filter of the documents the language client gives the server (an LSP document filter). */
export interface DocumentFilter {
    readonly scheme: string;
    readonly language?: string;
    readonly pattern?: string;
}

/**
 * The documents the language server is given, of each scheme it serves: those of a module language, and those whose file extension is a module's, as
 * VS Code's own Visual Basic (vb) and TeX languages claim .bas, .cls and .vbs, and a user may associate a module to another language.
 */
export function servedDocuments(): DocumentFilter[] {
    const pattern = `**/*.{${Object.values(ModuleFileExtensions).flat().join(",")}}`;
    return ServedSchemes.flatMap(scheme => [...Object.keys(ModuleFileExtensions).map(language => ({ scheme, language })), { scheme, pattern }]);
}

/** Whether the language server is given a document: one of a scheme it serves, of a module language or with a module's file extension. */
export function isServed(document: EditorDocument): boolean {
    const name = document.path.split("/").pop() ?? "";
    const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    return ServedSchemes.includes(document.scheme)
        && (document.languageId in ModuleFileExtensions || Object.values(ModuleFileExtensions).some(extensions => extensions.includes(extension)));
}

/** The type of debug adapter, as the DAP initialize request's adapterID says it. */
export const DebugAdapterId = "rdcore";

/** Why a platform root can't be used: a message for the user. */
export class PlatformRootError extends Error {}

/** The start of a process of the platform. */
export interface ProcessLaunch {
    readonly platformRoot: string;
    readonly executable: string;
    readonly args: string[];
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
}

/** The start of the language server, and the pipe it listens on. */
export interface LanguageServerLaunch extends ProcessLaunch {
    readonly pipeName: string;
}

/** The start of rdc as the platform's MCP server, and the platform's version, which the editor shows its tools as. */
export interface McpServerLaunch extends ProcessLaunch {
    readonly version: string | undefined;
}

interface PlatformManifest {
    platformVersion?: string;
    langService?: string;
    hostService?: string;
    parseServer?: string;
}

/** The verb of rdc that serves the platform's assistant tools to an assistant's host over standard input and output (RDCore McpCommand). */
export const McpVerb = "mcp";

/** A folder as the platform is given it: its absolute file: URI, with a trailing slash, escaped. */
export function folderUri(folder: string): string {
    const full = path.resolve(folder);
    return pathToFileURL(full.endsWith(path.sep) ? full : full + path.sep).href;
}

/** A new pipe name for a language server: rdc-ls-<12 random lowercase letters and digits>. */
export function newPipeName(): string {
    const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
    let random = "";
    for (let i = 0; i < 12; i++) {
        random += alphabet[randomInt(alphabet.length)];
    }
    return `rdc-ls-${random}`;
}

/** The path a client connects to for a pipe name: \\.\pipe\<name> on Windows, .NET's Unix domain socket elsewhere. */
export function pipePath(pipeName: string): string {
    return process.platform === "win32"
        ? `\\\\.\\pipe\\${pipeName}`
        : path.join(os.tmpdir(), `CoreFxPipe_${pipeName}`);
}

/** Reads the manifest of a platform root. */
export function readManifest(root: string): PlatformManifest {
    const file = path.join(root, ManifestFileName);
    if (!fs.existsSync(file)) {
        throw new PlatformRootError(`The platform root ${root} has no ${ManifestFileName}.`);
    }

    try {
        // a manifest written by PowerShell starts with a byte order mark.
        const json = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
        // the SDK reads the manifest without regard to the case of its property names.
        const byName = new Map(Object.entries(json).map(([key, value]) => [key.toLowerCase(), value]));
        const text = (name: string) => (typeof byName.get(name) === "string" ? (byName.get(name) as string) : undefined);
        return {
            platformVersion: text("platformversion"),
            langService: text("langservice"),
            hostService: text("hostservice"),
            parseServer: text("parseserver"),
        };
    } catch (error) {
        throw new PlatformRootError(`${file} is not a platform manifest: ${(error as Error).message}`);
    }
}

/**
 * The real path of the language server's executable the manifest names, under the platform root, with or without .exe. The language
 * server starts the environment host and the parse server itself: a manifest that names any of the three outside the platform root is
 * refused before anything is started (RDCore.SDK.Protocols RDCoreLanguageServerLaunch, PlatformRootConfinement). Where they are under it
 * is the manifest's to say: rdc at the root itself, or in a folder of its own.
 */
export function findLanguageServer(platformRoot: string): { root: string; executable: string } {
    const { root, executable } = findPlatformExecutable(platformRoot, "langService", "language server");
    return { root, executable };
}

/**
 * The real path of rdc, the executable the manifest names as its environment host (hostService), under the platform root, with or without
 * .exe: what serves the assistant tools (rdc mcp). It is refused for the same reasons as the language server.
 */
export function findRdc(platformRoot: string): { root: string; executable: string; manifest: PlatformManifest } {
    return findPlatformExecutable(platformRoot, "hostService", "rdc");
}

// the real path of the executable the manifest's property names, once every executable the manifest names is found under the platform root.
function findPlatformExecutable(
    platformRoot: string,
    property: "langService" | "hostService",
    what: string,
): { root: string; executable: string; manifest: PlatformManifest } {
    const root = path.resolve(platformRoot);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
        throw new PlatformRootError(`The platform root ${root} does not exist.`);
    }

    const manifest = readManifest(root);
    const wanted = manifest[property];
    if (!wanted || wanted.trim() === "") {
        throw new PlatformRootError(`The manifest of ${root} names no ${what} (${property}).`);
    }

    const realRoot = fs.realpathSync.native(root);
    const confined = (property: string, named: string, file: string) => {
        const real = realPath(file);
        if (!isUnder(realRoot, real)) {
            throw new PlatformRootError(`The manifest of ${root} names a ${property} outside the platform root: ${named}.`);
        }
        return real;
    };

    for (const other of ["hostService", "parseServer", "langService"] as const) {
        const named = manifest[other];
        if (other !== property && named && named.trim() !== "") {
            confined(other, named, manifestPath(root, named));
        }
    }

    const named = manifestPath(root, wanted);
    confined(property, wanted, named);
    const other = named.toLowerCase().endsWith(".exe") ? named.slice(0, -4) : named + ".exe";
    const found = [named, other].find(candidate => fs.existsSync(candidate));
    if (!found) {
        throw new PlatformRootError(`The ${what} the manifest of ${root} names is not there: ${named}.`);
    }

    return { root, executable: confined(property, wanted, found), manifest };
}

// a path the manifest names, relative to the platform root with either slash, as the system is to take it: its ".." is not folded here, so
// that realPath takes it where the system does (a link's target's parent, except on Windows, which folds it first).
function manifestPath(root: string, named: string): string {
    return root + path.sep + named.replace(/[\\/]/g, path.sep);
}

// the real path of a file, links followed, whether it is there or not: the real path of the part of it that is there, then the rest.
function realPath(file: string): string {
    if (fs.existsSync(file)) {
        return fs.realpathSync.native(file);
    }

    const parent = path.dirname(file);
    if (parent === file) {
        return file;
    }
    const name = path.basename(file);
    return name === ".." ? path.dirname(realPath(parent)) : name === "." ? realPath(parent) : path.join(realPath(parent), name);
}

function isUnder(realRoot: string, real: string): boolean {
    const relative = path.relative(realRoot, real);
    return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function environment(root: string): NodeJS.ProcessEnv {
    return { ...process.env, [PlatformRootEnvironmentVariable]: root };
}

/** How to start the language server for a workspace folder: --pipe-name <pipe> --workspace <uri> [--client-process-id <pid>]. */
export function prepareLanguageServer(platformRoot: string, workspaceFolder: string, clientProcessId?: number): LanguageServerLaunch {
    const { root, executable } = findLanguageServer(platformRoot);
    const pipeName = newPipeName();
    const args = ["--pipe-name", pipeName, "--workspace", folderUri(workspaceFolder)];
    if (clientProcessId !== undefined) {
        args.push("--client-process-id", String(clientProcessId));
    }

    return { platformRoot: root, executable, args, cwd: path.dirname(executable), env: environment(root), pipeName };
}

/**
 * How to start the debug adapter for a workspace folder: the language server's executable, with --dap --workspace <uri>. With no folder, --dap
 * alone: the adapter starts on a scratch workspace of its own, to run the file a launch names (its program) as a project of its own.
 */
export function prepareDebugAdapter(platformRoot: string, workspaceFolder?: string): ProcessLaunch {
    const { root, executable } = findLanguageServer(platformRoot);
    return {
        platformRoot: root,
        executable,
        args: workspaceFolder === undefined ? [DebugAdapterSwitch] : [DebugAdapterSwitch, "--workspace", folderUri(workspaceFolder)],
        cwd: path.dirname(executable),
        env: environment(root),
    };
}

/**
 * How to start the platform's MCP server for a workspace folder: rdc, with mcp --workspace <path>, speaking MCP over its standard input
 * and output (RDCore McpCommand, which takes the folder as a path, not a URI). rdc is started in its own folder and told the platform root,
 * as the language server is.
 */
export function prepareMcpServer(platformRoot: string, workspaceFolder: string): McpServerLaunch {
    const { root, executable, manifest } = findRdc(platformRoot);
    return {
        platformRoot: root,
        executable,
        args: [McpVerb, "--workspace", path.resolve(workspaceFolder)],
        cwd: path.dirname(executable),
        env: environment(root),
        version: manifest.platformVersion,
    };
}

/**
 * The platform's MCP server for the opened folders: rdc mcp on the folder of their first .rdproj (findProjectFolder), the folder the language
 * server opens. None when no platform root is set or no folder has a project; a platform root that can't be used throws PlatformRootError.
 */
export function mcpServerFor(platformRoot: string | undefined, openedFolders: readonly string[]): McpServerLaunch | undefined {
    const root = platformRoot?.trim();
    const project = findProjectFolder(openedFolders);
    return root && project ? prepareMcpServer(root, project) : undefined;
}

/**
 * Connects to the pipe the language server listens on, trying again until it is there: the server opens it once it has started.
 * Gives up when `gone` says the process ended, or after `timeoutMs`.
 */
export function connectToPipe(pipeName: string, options: { timeoutMs?: number; gone?: () => string | undefined } = {}): Promise<net.Socket> {
    const target = pipePath(pipeName);
    const deadline = Date.now() + (options.timeoutMs ?? 60_000);
    return new Promise((resolve, reject) => {
        const attempt = () => {
            const ended = options.gone?.();
            if (ended !== undefined) {
                reject(new Error(`The language server ended before it opened its pipe: ${ended}`));
                return;
            }

            const socket = net.connect(target);
            socket.once("connect", () => {
                socket.removeAllListeners("error");
                resolve(socket);
            });
            socket.once("error", (error: NodeJS.ErrnoException) => {
                socket.destroy();
                if (Date.now() >= deadline) {
                    reject(new Error(`The language server's pipe ${target} could not be connected to: ${error.message}`));
                } else {
                    setTimeout(attempt, 100);
                }
            });
        };
        attempt();
    });
}

/** A folder of the workspace: its path, its name, and its index among the workspace's folders. */
export interface WorkspaceFolderEntry {
    readonly path: string;
    readonly name: string;
    readonly index: number;
}

/**
 * The folder the platform opens, for both of the ways the language server is told it: the --workspace argument, and the language
 * client's workspace folder, which the client sends as the initialize request's rootUri and its only workspace folder. It is the
 * folder of the first .rdproj (findProjectFolder), which can be below the opened folder that holds it, else the first opened folder.
 * The server loads the project of its rootUri, and starts the rest of the platform on --workspace (RDCore.SDK RDCoreClientApp sends
 * the --workspace folder as rootUri): both name this one folder. Its index is the opened folder's that holds it.
 */
export function projectWorkspaceFolder(opened: readonly WorkspaceFolderEntry[], maxDepth = 4): WorkspaceFolderEntry | undefined {
    const project = findProjectFolder(opened.map(folder => folder.path), maxDepth);
    if (project === undefined) {
        return opened[0];
    }

    const full = path.resolve(project);
    const holder = opened.find(folder => {
        const relative = path.relative(path.resolve(folder.path), full);
        return !relative.startsWith("..") && !path.isAbsolute(relative);
    });
    return { path: full, name: path.basename(full), index: holder?.index ?? 0 };
}

/** The folder of the first .rdproj among the given folders: a folder's own, else the first found under it. */
export function findProjectFolder(folders: readonly string[], maxDepth = 4): string | undefined {
    for (const folder of folders) {
        if (fs.existsSync(path.join(folder, ".rdproj"))) {
            return folder;
        }
    }

    const skipped = new Set(["node_modules", ".git", "bin", "obj"]);
    const search = (folder: string, depth: number): string | undefined => {
        if (depth > maxDepth) {
            return undefined;
        }

        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(folder, { withFileTypes: true });
        } catch {
            return undefined;
        }

        if (entries.some(entry => entry.isFile() && entry.name === ".rdproj")) {
            return folder;
        }

        for (const entry of entries) {
            if (entry.isDirectory() && !skipped.has(entry.name)) {
                const found = search(path.join(folder, entry.name), depth + 1);
                if (found) {
                    return found;
                }
            }
        }

        return undefined;
    };

    for (const folder of folders) {
        const found = search(folder, 0);
        if (found) {
            return found;
        }
    }

    return undefined;
}
