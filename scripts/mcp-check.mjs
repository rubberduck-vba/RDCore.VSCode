// Starts `rdc mcp` the way the extension registers it for the editor's assistant (out/launch.js, built by esbuild.mjs), on a copy of a
// workspace, and checks the assistant tools over stdio with no model in the loop:
//   1. initialize: the server is RDCore's, at the platform's version;
//   2. tools/list: every tool the checks below call is listed;
//   3. tools/call: outline of the first module that declares a procedure, then, for that procedure, find_symbol, definition,
//      references and describe_at; get_diagnostics for the whole workspace; list_fixes and preview_fix for the first diagnostic that
//      has a fix; and rename, whose edit the server writes to the copy, which is checked on disk.
// A tool answered "still loading" is called again, for 300 s in all (scripts/mcp-loading.mjs).
// The copy is made in the system's temporary folder and deleted at the end: rename writes, and the workspace given is never touched.
//
// node scripts/mcp-check.mjs [--platform-root <folder>] [--workspace <folder>]
// Defaults: the platform root in RDCORE_SMOKE_PLATFORM_ROOT, else C:\Dev\RDCore\artifacts\rdcore-dev; the workspace samples/hello.

import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import { callWhileLoading } from "./mcp-loading.mjs";

const require = createRequire(import.meta.url);
const launch = require("../out/launch.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const option = name => {
    const index = process.argv.indexOf(name);
    return index > 0 ? process.argv[index + 1] : undefined;
};
const platformRoot = option("--platform-root") ?? process.env.RDCORE_SMOKE_PLATFORM_ROOT ?? "C:\\Dev\\RDCore\\artifacts\\rdcore-dev";
const source = path.resolve(option("--workspace") ?? path.join(here, "..", "samples", "hello"));

const moduleExtensions = new Set([".bas", ".cls", ".frm", ".doccls", ".vbs"]);
const skipped = new Set([".git", "node_modules", "bin", "obj", ".vs", ".vscode"]);
const failures = [];

function log(text) {
    console.log(`[${new Date().toISOString().slice(11, 23)}] ${text}`);
}

function withTimeout(promise, ms, what) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))),
    ]).finally(() => clearTimeout(timer));
}

function check(what, verdict) {
    log(`${what}: ${verdict === true ? "ok" : verdict}`);
    if (verdict !== true) {
        failures.push(`${what}: ${verdict}`);
    }
    return verdict === true;
}

function modulesUnder(folder, relative = "") {
    const found = [];
    for (const entry of readdirSync(path.join(folder, relative), { withFileTypes: true })) {
        const name = path.join(relative, entry.name);
        if (entry.isDirectory()) {
            found.push(...modulesUnder(folder, name));
        } else if (moduleExtensions.has(path.extname(entry.name).toLowerCase())) {
            found.push(name.split(path.sep).join("/"));
        }
    }
    return found.sort();
}

const workspace = mkdtempSync(path.join(os.tmpdir(), "rdcore-mcp-check-"));
cpSync(source, workspace, { recursive: true, filter: from => !skipped.has(path.basename(from)) });
const modules = modulesUnder(workspace);
log(`platform root ${platformRoot}`);
log(`workspace ${source}, copied to ${workspace} (${modules.length} modules)`);

const prepared = launch.prepareMcpServer(platformRoot, workspace);
log(`spawn ${prepared.executable} ${prepared.args.join(" ")}`);
const child = spawn(prepared.executable, prepared.args, { cwd: prepared.cwd, env: prepared.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
const exit = new Promise(resolve => child.once("exit", (code, signal) => resolve(code ?? signal)));
let stderr = "";
child.stderr.on("data", data => (stderr += data.toString()));
child.on("error", error => failures.push(`rdc mcp: ${error.message}`));

let nextId = 1;
const pending = new Map();
readline.createInterface({ input: child.stdout }).on("line", line => {
    let message;
    try {
        message = JSON.parse(line);
    } catch {
        failures.push(`rdc mcp wrote a line that is not JSON on stdout: ${line.slice(0, 200)}`);
        return;
    }
    if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
    }
});
const send = message => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const request = (method, params, ms = 120_000) => {
    const id = nextId++;
    const answer = new Promise(resolve => pending.set(id, resolve));
    send({ id, method, params });
    return withTimeout(answer, ms, method);
};

// a tool's answer: its structured content, or an Error with the text the server gave. While the workspace loads, the server answers "still
// loading": the tool is called again, up to the total wait in mcp-loading.mjs.
async function call(name, args, ms = 120_000) {
    const started = Date.now();
    const answer = await callWhileLoading(() => request("tools/call", { name, arguments: args }, ms), `${name} ${JSON.stringify(args)}`, {
        onLoading: (calls, waited) => log(`${name}: the workspace is still loading after ${Math.round(waited / 1000)} s; calling again.`),
    });
    const took = `${Date.now() - started} ms`;
    if (answer.error) {
        throw new Error(`${name} ${JSON.stringify(args)}: error ${JSON.stringify(answer.error)} (${took})`);
    }
    const text = (answer.result?.content ?? []).map(part => part.text ?? "").join("\n");
    if (answer.result?.isError) {
        throw new Error(`${name} ${JSON.stringify(args)}: ${text} (${took})`);
    }
    log(`${name} ${JSON.stringify(args).slice(0, 120)} (${took})\n    ${text.split(/\r?\n/).slice(0, 4).join("\n    ")}`);
    return { text, content: answer.result?.structuredContent ?? {} };
}

async function run() {
    const initialize = await request("initialize", {
        protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "rdcore-vscode mcp-check", version: "0.1.0" },
    }, 60_000);
    if (!check("initialize", initialize.error ? `error ${JSON.stringify(initialize.error)}` : true)) {
        return;
    }
    const server = initialize.result.serverInfo ?? {};
    log(`serverInfo ${JSON.stringify(server)}; protocol ${initialize.result.protocolVersion}`);
    check("the server is RDCore's", server.name === "rdcore" || `serverInfo.name is ${JSON.stringify(server.name)}`);
    if (prepared.version) {
        check(`the server is the platform's version (${prepared.version})`,
            String(server.version ?? "").startsWith(prepared.version) || `serverInfo.version is ${JSON.stringify(server.version)}`);
    }
    send({ method: "notifications/initialized" });

    const listed = await request("tools/list", {}, 60_000);
    const tools = (listed.result?.tools ?? []).map(tool => tool.name);
    log(`tools/list: ${tools.join(", ")}`);
    const called = ["outline", "find_symbol", "definition", "references", "describe_at", "get_diagnostics", "list_fixes", "preview_fix", "rename"];
    const missing = called.filter(name => !tools.includes(name));
    if (!check("tools/list lists every tool checked here", missing.length === 0 || `missing ${missing.join(", ")}`)) {
        return;
    }

    // the first module that declares a procedure, and its first procedure. The first call brings the platform up: it takes longer, and is
    // called again while the workspace loads.
    let target;
    for (const module of modules) {
        const { content } = await call("outline", { path: module });
        const entry = (content.entries ?? []).find(item => /\b(Sub|Function)\b/.test(item.declaration ?? ""));
        if (entry) {
            target = { path: module, name: entry.name, line: entry.selectionRange.start.line, column: entry.selectionRange.start.column + 1 };
            break;
        }
    }
    if (!check("outline finds a procedure in a module of the workspace", target !== undefined || `none in ${modules.join(", ")}`)) {
        return;
    }
    log(`target: ${target.name} at ${target.path}:${target.line}:${target.column}`);
    const at = { path: target.path, line: target.line, column: target.column };
    const sameLine = location => location?.path === target.path && location?.range?.start?.line === target.line;

    const symbols = (await call("find_symbol", { query: target.name })).content.symbols ?? [];
    check(`find_symbol ${target.name}`, symbols.some(symbol => symbol.name === target.name && sameLine(symbol.location))
        || `no ${target.name} at ${target.path}:${target.line} among ${JSON.stringify(symbols.map(symbol => symbol.location))}`);

    const definitions = (await call("definition", at)).content.locations ?? [];
    check("definition", definitions.some(sameLine) || `the locations are ${JSON.stringify(definitions)}`);

    const references = (await call("references", { ...at, includeDeclaration: true })).content.locations ?? [];
    check("references include the declaration", references.some(sameLine) || `the locations are ${JSON.stringify(references)}`);

    const described = await call("describe_at", at);
    check("describe_at names the procedure", described.text.includes(target.name) || `the answer is ${JSON.stringify(described.text.slice(0, 300))}`);

    const diagnostics = (await call("get_diagnostics", {})).content.diagnostics ?? [];
    const strangers = diagnostics.map(item => item.location?.path).filter(where => !modules.includes(where));
    log(`get_diagnostics: ${diagnostics.length} diagnostics, codes ${JSON.stringify([...new Set(diagnostics.map(item => item.code))])}`);
    check("get_diagnostics are on the workspace's modules", strangers.length === 0 || `also on ${JSON.stringify([...new Set(strangers)])}`);

    // the fixes of the diagnostics that say they have one, until a fix with an edit is found (a rename, run from an editor, has none),
    // and that fix's edit.
    let edited;
    for (const fixable of diagnostics.filter(item => item.hasFix).slice(0, 20)) {
        const where = fixable.location;
        const fixes = (await call("list_fixes", { path: where.path, line: where.range.start.line, column: where.range.start.column })).content.fixes ?? [];
        if (!check(`list_fixes lists a fix for ${fixable.code} at ${where.path}:${where.range.start.line}`,
            fixes.length > 0 || "none, though get_diagnostics says it has one")) {
            break;
        }
        edited = fixes.find(fix => fix.hasEdit);
        if (edited) {
            break;
        }
    }
    if (edited) {
        const preview = await call("preview_fix", { fixId: edited.fixId });
        const files = preview.content.files ?? [];
        check("preview_fix shows an edit of the workspace's modules", (files.length > 0 && files.every(file => modules.includes(file.path)
            && (file.diff ?? "").length > 0)) || `the files are ${JSON.stringify(files.map(file => file.path))}`);
    } else {
        log("get_diagnostics: no fix with an edit among the diagnostics', so preview_fix is not checked.");
    }

    const before = readFileSync(path.join(workspace, target.path), "utf8");
    const newName = `${target.name}Renamed`;
    const renamed = await call("rename", { ...at, newName });
    const after = readFileSync(path.join(workspace, target.path), "utf8");
    const declaration = after.split(/\r?\n/)[target.line - 1] ?? "";
    check(`rename to ${newName} is written to the module`, (after !== before && declaration.includes(newName))
        || `line ${target.line} is now ${JSON.stringify(declaration)}; the answer was ${JSON.stringify(renamed.text.slice(0, 300))}`);
}

try {
    if (!existsSync(source)) {
        throw new Error(`no workspace at ${source}`);
    }
    await run();
} catch (error) {
    failures.push(error.message);
}

// the session ends when stdin closes; nothing of the script's own outlives it.
child.stdin.end();
try {
    log(`rdc mcp ended by itself, exit code ${await withTimeout(exit, 30_000, "rdc mcp exit")}.`);
} catch {
    failures.push("rdc mcp did not end within 30 s of its stdin closing; it was killed.");
    child.kill();
    await exit;
}
if (failures.length > 0 && stderr.trim()) {
    console.log(`rdc mcp stderr (last 2000 characters):\n${stderr.slice(-2000)}`);
}
rmSync(workspace, { recursive: true, force: true });

console.log("\n=== Result ===");
if (failures.length === 0) {
    console.log("OK: every check above passed; rdc mcp ended.");
} else {
    for (const failure of failures) {
        console.log(`FAILED: ${failure}`);
    }
    process.exitCode = 1;
}
