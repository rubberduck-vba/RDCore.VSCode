// What the extension contributes for the editor's pairs: node --test test/
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const json = name => JSON.parse(read(name));
const contributes = json("package.json").contributes;

test("VBA and VBScript have format on type on, and type over and delete a pair whoever typed it", () => {
    for (const language of ["vba", "vbscript"]) {
        const defaults = contributes.configurationDefaults[`[${language}]`];

        assert.equal(defaults["editor.formatOnType"], true, language);
        assert.equal(defaults["editor.autoClosingOvertype"], "always", language);
        assert.equal(defaults["editor.autoClosingDelete"], "always", language);
    }
});

test("VBA and VBScript have suggestions open in comments and strings, VS Code's own default in code, and none made of the document's words", () => {
    for (const language of ["vba", "vbscript"]) {
        const defaults = contributes.configurationDefaults[`[${language}]`];

        assert.deepEqual(defaults["editor.quickSuggestions"], { other: "offWhenInlineCompletions", comments: "on", strings: "on" }, language);
        assert.equal(defaults["editor.wordBasedSuggestions"], "off", language);
    }
});

test("no pair closes inside a string or a comment", () => {
    for (const pair of json("language-configuration.json").autoClosingPairs) {
        assert.deepEqual(pair.notIn, ["string", "comment"], pair.open);
    }
});

test("each language has the grammar of its scope name, and the package ships it", () => {
    const shipped = read(".vscodeignore").split(/\r?\n/);
    assert.deepEqual(contributes.grammars.map(grammar => grammar.language), contributes.languages.map(language => language.id));
    for (const { path, scopeName } of contributes.grammars) {
        assert.equal(json(path).scopeName, scopeName, path);
        assert.ok(shipped.includes(`!${path.split("/")[1]}/**`), `.vscodeignore leaves ${path} out`);
    }
});
