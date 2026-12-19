// The platform launch rules and module files as the extension runs them (out/launch.js, built by esbuild.mjs): node --test test/
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const launch = require("../out/launch.js");
const here = path.dirname(fileURLToPath(import.meta.url));

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rdcore-vscode-platform-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

// an executable as the platform's publish names it on this system: with .exe on Windows, without elsewhere.
const exe = name => (process.platform === "win32" ? `${name}.exe` : name);

const LanguageServer = `RDCore.LanguageServer/${exe("RDCore.LanguageServer")}`;
const ParseServer = `RDCore.Parsing/${exe("RDCore.ParseServer")}`;

// a platform root with its manifest and an (empty) file for each path the manifest names that is under the root.
function platform(name, manifest) {
    const root = path.join(scratch, name);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, launch.ManifestFileName), JSON.stringify(manifest));
    for (const named of [manifest.hostService, manifest.langService, manifest.parseServer]) {
        const file = path.resolve(root, named);
        if (!path.relative(root, file).startsWith("..")) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, "");
        }
    }
    return root;
}

// a file outside every platform root of the tests, which a manifest may name.
function outsideFile(name) {
    const file = path.join(scratch, "outside", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
    return file;
}

const workspace = path.join(scratch, "workspace");
fs.mkdirSync(workspace, { recursive: true });

for (const [layout, hostService] of [
    ["rdc at the platform root", exe("rdc")],
    ["rdc in a folder of its own", `RDCore.CLI/${exe("rdc")}`],
]) {
    test(`the language server and the debug adapter start as the manifest's langService, in its folder, told the platform root: ${layout}`, () => {
        const root = platform(`layout-${hostService.length}`, { hostService, langService: LanguageServer, parseServer: ParseServer });
        const server = fs.realpathSync.native(path.join(root, LanguageServer));

        const ls = launch.prepareLanguageServer(root, workspace, 4242);
        assert.equal(ls.executable, server);
        assert.equal(ls.cwd, path.dirname(server));
        assert.equal(ls.env[launch.PlatformRootEnvironmentVariable], root);
        assert.deepEqual(ls.args, ["--pipe-name", ls.pipeName, "--workspace", launch.folderUri(workspace), "--client-process-id", "4242"]);

        const dap = launch.prepareDebugAdapter(root, workspace);
        assert.equal(dap.executable, server);
        assert.equal(dap.cwd, path.dirname(server));
        assert.equal(dap.env[launch.PlatformRootEnvironmentVariable], root);
        assert.deepEqual(dap.args, [launch.DebugAdapterSwitch, "--workspace", launch.folderUri(workspace)]);

        // F5 with no folder open: the adapter is told no workspace, and starts on a scratch one of its own.
        assert.deepEqual(launch.prepareDebugAdapter(root).args, [launch.DebugAdapterSwitch]);
    });

    test(`the assistant tools' MCP server starts as the manifest's hostService with mcp, in its folder, told the platform root: ${layout}`, () => {
        const root = platform(`mcp-layout-${hostService.length}`, {
            platformVersion: "0.2.11", hostService, langService: LanguageServer, parseServer: ParseServer,
        });
        const rdc = fs.realpathSync.native(path.join(root, hostService));

        const mcp = launch.prepareMcpServer(root, workspace);
        assert.equal(mcp.executable, rdc);
        assert.equal(mcp.cwd, path.dirname(rdc));
        assert.equal(mcp.env[launch.PlatformRootEnvironmentVariable], root);
        assert.deepEqual(mcp.args, ["mcp", "--workspace", path.resolve(workspace)]);
        assert.equal(mcp.version, "0.2.11");
    });
}

for (const property of ["hostService", "parseServer"]) {
    test(`a manifest that names its ${property} outside the platform root is refused before anything starts`, () => {
        const manifest = { hostService: exe("rdc"), langService: LanguageServer, parseServer: ParseServer };
        manifest[property] = `../outside/${path.basename(outsideFile(path.basename(manifest[property])))}`;
        const root = platform(`outside-${property}`, manifest);

        for (const prepare of [() => launch.prepareLanguageServer(root, workspace), () => launch.prepareDebugAdapter(root, workspace)]) {
            assert.throws(prepare, error => error instanceof launch.PlatformRootError && error.message.includes(property));
        }
    });
}

for (const property of ["langService", "parseServer"]) {
    test(`a manifest that names its ${property} outside the platform root is refused before the MCP server starts`, () => {
        const manifest = { hostService: exe("rdc"), langService: LanguageServer, parseServer: ParseServer };
        manifest[property] = `../outside/${path.basename(outsideFile(path.basename(manifest[property])))}`;
        const root = platform(`mcp-outside-${property}`, manifest);

        assert.throws(() => launch.prepareMcpServer(root, workspace), error => error instanceof launch.PlatformRootError && error.message.includes(property));
    });
}

test("a hostService outside the platform root is refused before the MCP server starts", () => {
    const outside = `../outside/${path.basename(outsideFile(exe("rdc")))}`;
    const root = platform("mcp-outside-hostService", { hostService: outside, langService: LanguageServer, parseServer: ParseServer });

    assert.throws(() => launch.prepareMcpServer(root, workspace), error => error instanceof launch.PlatformRootError && error.message.includes("hostService"));
});

test("the editor is given an MCP server for the opened folders only when a platform root is set and a folder has a project", () => {
    const root = platform("mcp-for-folders", { hostService: exe("rdc"), langService: LanguageServer, parseServer: ParseServer });
    const project = path.join(scratch, "mcp-project");
    const bare = path.join(scratch, "mcp-bare");
    fs.mkdirSync(path.join(project, "src"), { recursive: true });
    fs.mkdirSync(bare, { recursive: true });
    fs.writeFileSync(path.join(project, ".rdproj"), "{}");

    assert.deepEqual(launch.mcpServerFor(root, [bare, project])?.args, ["mcp", "--workspace", project]);
    assert.equal(launch.mcpServerFor(root, [bare]), undefined);
    assert.equal(launch.mcpServerFor("  ", [project]), undefined);
    assert.equal(launch.mcpServerFor(undefined, [project]), undefined);
});

// a document the editor holds, as isServed takes it: the scheme and path of its URI, and its language.
const held = (scheme, documentPath, languageId) => ({ scheme, path: documentPath, languageId });

test("the server is given a file and an untitled buffer of a module language, or with a module's file extension, and nothing else", () => {
    const served = [
        held("file", "/c:/work/Module1.bas", "vba"),
        held("file", "/c:/elsewhere/Script.vbs", "vbscript"),
        held("untitled", "Untitled-1", "vba"),
        held("untitled", "Untitled-2", "vbscript"),
        // a module opened in another language, VS Code's own Visual Basic or a language the user associates, is served by its file extension.
        held("file", "/c:/work/Form1.FRM", "vb"),
        held("untitled", "/c:/work/New.cls", "plaintext"),
    ];
    const notServed = [
        held("untitled", "Untitled-3", "plaintext"),
        held("file", "/c:/work/notes.txt", "plaintext"),
        held("file", "/c:/work/bas", "plaintext"),
        // the same module seen through another scheme (a commit's copy, a diff's) is the server's only as the file it is.
        held("git", "/c:/work/Module1.bas", "vba"),
        held("vscode-notebook-cell", "/c:/work/Notes.ipynb", "vba"),
    ];

    for (const document of served) {
        assert.ok(launch.isServed(document), JSON.stringify(document));
    }
    for (const document of notServed) {
        assert.ok(!launch.isServed(document), JSON.stringify(document));
    }
});

test("the language client selects, in each scheme the server is given, each module language and each module file extension", () => {
    const filters = launch.servedDocuments();
    const pattern = `**/*.{${Object.values(launch.ModuleFileExtensions).flat().join(",")}}`;

    assert.deepEqual([...launch.ServedSchemes].sort(), ["file", "untitled"]);
    for (const scheme of launch.ServedSchemes) {
        const ofScheme = filters.filter(filter => filter.scheme === scheme);
        const languages = ofScheme.filter(filter => filter.language).map(filter => filter.language);
        assert.deepEqual(languages.sort(), Object.keys(launch.ModuleFileExtensions).sort(), scheme);
        assert.deepEqual(ofScheme.filter(filter => filter.pattern).map(filter => filter.pattern), [pattern], scheme);
    }
    assert.equal(filters.length, launch.ServedSchemes.length * (Object.keys(launch.ModuleFileExtensions).length + 1), "no filter of another scheme");
});

test("a manifest that names its hostService through a link to a folder outside the platform root is refused", () => {
    const root = platform("linked-host", { hostService: exe("rdc"), langService: LanguageServer, parseServer: ParseServer });
    const outside = path.dirname(outsideFile(exe("rdc")));
    // a junction on Windows, which needs no privilege; a symbolic link elsewhere.
    fs.symlinkSync(outside, path.join(root, "Linked"), "junction");
    const manifest = { hostService: `Linked/${exe("rdc")}`, langService: LanguageServer, parseServer: ParseServer };
    fs.writeFileSync(path.join(root, launch.ManifestFileName), JSON.stringify(manifest));

    assert.throws(
        () => launch.prepareLanguageServer(root, workspace),
        error => error instanceof launch.PlatformRootError && error.message.includes("hostService"));
});

test("a manifest path with .. that stays under the platform root is accepted", () => {
    const root = platform("dot-dot-inside", { hostService: exe("rdc"), langService: LanguageServer, parseServer: `RDCore.LanguageServer/../${ParseServer}` });

    assert.equal(launch.prepareLanguageServer(root, workspace).executable, fs.realpathSync.native(path.join(root, LanguageServer)));
});

test("package.json contributes each module language with the module file extensions the client serves, and associates only its own", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));
    const contributed = Object.fromEntries(manifest.contributes.languages.map(language => [language.id, language.extensions]));

    assert.deepEqual(Object.keys(contributed).sort(), Object.keys(launch.ModuleFileExtensions).sort());
    for (const [language, extensions] of Object.entries(launch.ModuleFileExtensions)) {
        assert.deepEqual(contributed[language], extensions.map(extension => `.${extension}`), language);
    }

    // a default association opens a module in the language that contributes its extension.
    for (const [pattern, language] of Object.entries(manifest.contributes.configurationDefaults["files.associations"])) {
        assert.ok(contributed[language]?.includes(pattern.replace(/^\*/, "")), `${pattern} -> ${language}`);
    }
});

// the server folds a module's header (kind imports): VS Code opens it folded only with this default.
test("package.json folds imports by default in VBA, where the server's module header fold is one", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));

    assert.equal(manifest.contributes.configurationDefaults["[vba]"]["editor.foldingImportsByDefault"], true);
});
