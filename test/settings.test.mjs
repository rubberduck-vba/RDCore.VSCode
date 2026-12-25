// The settings code as the extension runs it (out/settings.js, built by esbuild.mjs): node --test test/
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const settings = require("../out/settings.js");
const here = path.dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));

test("the server is answered only what a user set: a setting no one set keeps the server's own value, never VS Code's default", () => {
    const answer = settings.setValuesOf({ defaultValue: { inlayHints: { arguments: true, names: true } }, globalValue: { inlayHints: { arguments: false } } });

    assert.deepEqual(answer, { inlayHints: { arguments: false } });
    assert.deepEqual(settings.setValuesOf({}), {});
    assert.deepEqual(settings.setValuesOf(undefined), {});
});

test("a folder's value is over the workspace's, which is over the user's; an object is merged member by member, a list replaced whole", () => {
    const answer = settings.setValuesOf({
        globalValue: { formatting: { indentSpaces: 2, alignComments: true }, analysis: { disabledDiagnostics: ["RDC00001", "RDC00002"] } },
        workspaceValue: { formatting: { indentSpaces: 3 }, analysis: { disabledDiagnostics: ["RDC00003"] } },
        workspaceFolderValue: { formatting: { indentSpaces: 4 } },
    });

    assert.deepEqual(answer, {
        formatting: { indentSpaces: 4, alignComments: true },
        analysis: { disabledDiagnostics: ["RDC00003"] },
    });
});

test("a workspace's value of a setting that is the machine's is not answered, and the user's is", () => {
    const machine = settings.machineKeysOf([
        { key: "rdcore.platform.allowed", scope: "machine" },
        { key: "rdcore.formatting.indentSpaces", scope: "resource" },
        { key: "rdcore.platformRoot", scope: "machine-overridable" },
    ]);
    assert.deepEqual(machine, ["platform.allowed"]);

    const answer = settings.setValuesOf({
        globalValue: { platform: { allowed: ["user"] } },
        workspaceValue: { platform: { allowed: ["workspace"] }, formatting: { indentSpaces: 8 } },
        workspaceFolderValue: { Platform: { Allowed: ["folder"] } },
    }, machine);

    assert.deepEqual(answer, { platform: { allowed: ["user"] }, formatting: { indentSpaces: 8 } });
});

test("the settings contributed are read from package.json, from each of its categories", () => {
    const keys = settings.contributedSettings(packageJson).map(setting => setting.key);
    assert.ok(keys.includes("rdcore.platformRoot"), "package.json contributes rdcore.platformRoot");

    const several = settings.contributedSettings({ contributes: { configuration: [
        { id: "rdcore.formatting", properties: { "rdcore.formatting.indentSpaces": { type: "integer", scope: "resource" } } },
        { id: "rdcore.platform", properties: { "rdcore.platform.allowed": { type: "array", scope: "machine" } } },
    ] } });
    assert.deepEqual(several, [
        { key: "rdcore.formatting.indentSpaces", scope: "resource" },
        { key: "rdcore.platform.allowed", scope: "machine" },
    ]);
});

test("a setting the server asks to change is the contributed key it reads back, whatever the case of either", () => {
    const contributed = [{ key: "rdcore.analysis.disabledDiagnostics" }, { key: "rdcore.formatting.indentSpaces" }];

    assert.equal(settings.contributedKeyOf("Analysis.DisabledDiagnostics", contributed), "rdcore.analysis.disabledDiagnostics");
    assert.equal(settings.contributedKeyOf("Analysis.AllowedNames", contributed), undefined);
});

test("an item is added to a list or removed from it, and a list that already is what was asked is not written", () => {
    assert.deepEqual(settings.changedList(undefined, "RDC01001", false), ["RDC01001"]);
    assert.deepEqual(settings.changedList(["RDC00001"], "RDC01001", false), ["RDC00001", "RDC01001"]);
    assert.equal(settings.changedList(["rdc01001"], "RDC01001", false), undefined, "the list holds it already, in another case");

    assert.deepEqual(settings.changedList(["RDC00001", "rdc01001"], "RDC01001", true), ["RDC00001"]);
    assert.equal(settings.changedList(["RDC00001"], "RDC01001", true), undefined, "the list does not hold it");
    assert.equal(settings.changedList(undefined, "RDC01001", true), undefined);
});

test("a scope is the number the server writes it as (SettingScope)", () => {
    assert.equal(settings.SettingScope.Platform, 0);
    assert.equal(settings.SettingScope.Workspace, 1);
});

// every text package.json shows a user is a placeholder that package.nls.json gives in English, and package.nls.fr.json in French. The one exception is a
// text of the platform's settings that the platform gives in English only: an extension's section is headed with its name (rdcore.diagnostics.title,
// "Diagnostics"), which VS Code shows in French as package.nls.json has it.
test("every text of package.json is given in English and in French", () => {
    const placeholders = [...JSON.stringify(packageJson).matchAll(/"%([^"%]+)%"/g)].map(match => match[1]);
    assert.ok(placeholders.length > 0, "package.json refers to its texts");

    const read = file => JSON.parse(fs.readFileSync(path.join(here, "..", file), "utf8"));
    const english = read("package.nls.json");
    const french = read("package.nls.fr.json");
    const platformsFrench = read(path.join("settings", "rdcore.nls.fr.json"));
    const englishOnly = Object.keys(read(path.join("settings", "rdcore.nls.json"))).filter(key => !(key in platformsFrench));
    for (const key of placeholders) {
        assert.ok(english[key], `no English text for %${key}%`);
        if (englishOnly.includes(key)) {
            assert.ok(!(key in french), `%${key}% has a French text the platform does not give`);
            continue;
        }

        assert.ok(french[key], `no French text for %${key}%`);
        assert.notEqual(french[key], english[key], `%${key}% is not translated`);
    }

    assert.deepEqual([...Object.keys(french), ...englishOnly].sort(), Object.keys(english).sort(), "the French texts are the English ones'");
});

// the texts the extension shows at run time (vscode.l10n.t) are given in French too, and each says what the English one says of the same arguments.
test("every text the extension shows at run time is given in French", () => {
    assert.equal(packageJson.l10n, "./l10n", "package.json names the folder of the texts");
    const source = fs.readdirSync(path.join(here, "..", "src")).map(file => fs.readFileSync(path.join(here, "..", "src", file), "utf8")).join("\n");
    const shown = [...source.matchAll(/vscode\.l10n\.t\(\s*"((?:[^"\\]|\\.)*)"/g)].map(match => JSON.parse(`"${match[1]}"`));
    assert.ok(shown.length > 0, "the extension shows texts of its own");

    const french = JSON.parse(fs.readFileSync(path.join(here, "..", "l10n", "bundle.l10n.fr.json"), "utf8"));
    for (const text of shown) {
        assert.ok(french[text], `no French text for "${text}"`);
        assert.deepEqual(french[text].match(/\{\d+\}/g)?.sort(), text.match(/\{\d+\}/g)?.sort(), `"${text}" has other arguments in French`);
    }
});

test("a setting is one setting whatever the case it is written in at each scope, as the server reads it", () => {
    const answer = settings.setValuesOf({ globalValue: { formatting: { indentSpaces: 2 } }, workspaceValue: { Formatting: { IndentSpaces: 5 } } });

    assert.deepEqual(answer, { formatting: { indentSpaces: 5 } });
});

test("a merge puts the platform's categories after the extension's own, and its texts in place of the ones it had", async () => {
    const { merged } = await import("../scripts/settings-contribution.mjs");
    const own = { title: "RDCore", properties: { "rdcore.platformRoot": { type: "string" } } };
    const before = { name: "rdcore-vscode", contributes: { commands: [], configuration: [own, { id: "rdcore.gone", properties: {} }] } };
    const nls = { "package.nls.json": { "extension.description": "mine", "rdcore.gone.title": "Gone", "rdcore.formatting.title": "Old" } };
    const generated = {
        configuration: [{ id: "rdcore.formatting", title: "%rdcore.formatting.title%", properties: {} }],
        texts: { "package.nls.json": { "rdcore.formatting.title": "Formatting" } },
        previous: { "package.nls.json": { "rdcore.gone.title": "Gone", "rdcore.formatting.title": "Old" } },
    };

    const result = merged(before, nls, generated);

    assert.deepEqual(result.packageJson.contributes.configuration.map(category => category.id ?? category.title), ["RDCore", "rdcore.formatting"]);
    assert.deepEqual(result.packageJson.contributes.commands, [], "the rest of package.json is kept");
    assert.deepEqual(result.packageNls["package.nls.json"], { "extension.description": "mine", "rdcore.formatting.title": "Formatting" });
});

// what package.json contributes for the platform's settings is what a platform wrote (settings/, from rdc config --schema vscode), never edited by hand.
test("package.json and its texts are what the platform's settings make them", () => {
    const check = spawnSync(process.execPath, [path.join(here, "..", "scripts", "settings-contribution.mjs"), "--check"], { encoding: "utf8" });

    assert.equal(check.status, 0, check.stderr);
    const keys = settings.contributedSettings(packageJson).map(setting => setting.key);
    assert.ok(keys.includes("rdcore.inlayHints.arguments"), "the platform's settings are contributed");
});

// what a user chose, and what is written so that it decides again for a language: undefined, nothing is said and nothing is written.
const kept = [
    ["no setting", {}, {}, {}, undefined],
    ["UTF-8", { globalValue: "utf8" }, {}, {}, undefined],
    ["UTF-8 with its mark", { globalValue: "utf8bom" }, {}, {}, undefined],
    ["Windows-1252", { globalValue: "windows1252" }, {}, {}, undefined],
    ["another, in the user's settings", { globalValue: "shiftjis" }, {}, {}, ["files.autoGuessEncoding", false, "user"]],
    ["another, in the workspace's", { globalValue: "utf8", workspaceValue: "windows1251" }, {}, {}, ["files.autoGuessEncoding", false, "workspace"]],
    ["another, in the folder's", { workspaceValue: "utf8", workspaceFolderValue: "windows1251" }, {}, {}, ["files.autoGuessEncoding", false, "folder"]],
    ["another, that the workspace replaces", { globalValue: "windows1251", workspaceValue: "utf8" }, {}, {}, undefined],
    ["another, for the language, which wins over a folder's for all languages", { globalLanguageValue: "windows1251", workspaceFolderValue: "utf8" }, {}, {}, ["files.autoGuessEncoding", false, "user"]],
    ["another for all languages, and one the defaults read for this one", { globalValue: "windows1251", globalLanguageValue: "windows1252" }, {}, {}, undefined],
    ["another, and no guess for the language already", { globalValue: "windows1251" }, { globalLanguageValue: false }, {}, undefined],
    ["another, and candidates for the language already", { globalValue: "windows1251" }, {}, { workspaceLanguageValue: ["utf8", "windows1251"] }, undefined],
    ["another, and a guess among all encodings", { globalValue: "shiftjis" }, { globalValue: true }, {}, ["files.candidateGuessEncodings", [], "user"]],
    ["a guess among all encodings, and no encoding", {}, { workspaceValue: true }, {}, ["files.candidateGuessEncodings", [], "workspace"]],
    ["a guess for the language alone", {}, { workspaceLanguageValue: true }, {}, ["files.candidateGuessEncodings", [], "workspace"]],
    ["a guess for the language, and candidates for all languages", {}, { globalLanguageValue: true }, { globalValue: ["shiftjis"] }, ["files.candidateGuessEncodings", ["shiftjis"], "user"]],
    ["a guess for the language, and candidates for it", { globalValue: "shiftjis" }, { globalLanguageValue: true }, { globalLanguageValue: ["utf8", "shiftjis"] }, undefined],
    ["a guess among all encodings, that the workspace turns off", {}, { globalValue: true, workspaceValue: false }, {}, undefined],
    ["candidates of their own for all languages", {}, { globalValue: true }, { workspaceValue: ["utf8", "shiftjis"] }, ["files.candidateGuessEncodings", ["utf8", "shiftjis"], "workspace"]],
    ["candidates of their own, and no guess", {}, {}, { globalValue: ["utf8", "shiftjis"] }, undefined],
    ["the defaults' own candidates for all languages", {}, { globalValue: true }, { globalValue: ["utf8", "windows1252"] }, undefined],
];

for (const [name, encoding, autoGuess, candidates, expected] of kept) {
    test(`a user's encoding is kept where they set it: ${name}`, () => {
        // the extension's own defaults, which VS Code answers beside what the user set, are not the user's.
        const keep = settings.encodingToKeep(
            { defaultValue: "utf8", ...encoding },
            { defaultValue: false, defaultLanguageValue: true, ...autoGuess },
            { defaultValue: [], defaultLanguageValue: ["utf8", "windows1252"], ...candidates },
        );

        assert.deepEqual(keep && [keep.key, keep.value, keep.level], expected);
    });
}
