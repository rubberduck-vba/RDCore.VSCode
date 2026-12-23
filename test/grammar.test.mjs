// The grammars mark strings and comments, which decides where VS Code pairs a quote or a parenthesis (test/textmate.mjs): node --test test/
import assert from "node:assert/strict";
import { test } from "node:test";
import { masksOf, pairsAt, scopesOf } from "./textmate.mjs";

// each row is lines of code, each with the mask under it: s a string, c a comment, . anything else. A string's closing quote is code.
function check(scopeName, rows) {
    for (const row of rows) {
        const lines = row.map(([line]) => line);
        assert.deepEqual(masksOf(scopeName, lines), row.map(([, mask]) => mask), lines.join("\n"));
    }
}

const both = [
    [[`x = "a" & b`,
      `....ss.....`]],
    [[`x = "a""b" & c`,
      `....sssss.....`]],
    [[`x = """" & c`,
      `....sss.....`]],
    [[`x = "" & "`,
      `....s....s`]],
    // an open string ends at the end of its line
    [[`x = "ab`,
      `....sss`],
     [`y = 1`,
      `.....`]],
    [[`x = """`,
      `....sss`]],
    [[`x = "it's" ' say "hi`,
      `....sssss..ccccccccc`],
     [`y = "z"`,
      `....ss.`]],
    [[`' "a" Rem`,
      `ccccccccc`]],
    [[`Rem say "hi"`,
      `cccccccccccc`]],
    [[`  rem x`,
      `..ccccc`]],
    [[`Rem`,
      `ccc`]],
    [[`x = 1: REM "`,
      `.......ccccc`]],
    [[`If x Then Rem "`,
      `..........ccccc`]],
    [[`Else Rem "`,
      `.....ccccc`]],
    // not a Rem statement
    [[`Remark = "a"`,
      `.........ss.`]],
    [[`x.Rem "a"`,
      `......ss.`]],
    [[`    .Rem "a"`,
      `.........ss.`]],
    [[`x = y!Rem & "a"`,
      `............ss.`]],
    [[`x.Then Rem "`,
      `...........s`]],
    [[`Call Rem2("a")`,
      `..........ss..`]],
    [[`x = "a: Rem b" & c`,
      `....sssssssss.....`]],
    // a bracketed name holds no string and no comment
    [[`x = [a"b] + [c'd] & "e"`,
      `....................ss.`]],
    [[`x = [it's`,
      `.......cc`]],
];

test("strings and comments are marked the same in VBA and in VBScript", () => {
    check("source.vba", both);
    check("source.vbscript", both);
});

test("in VBA a comment that ends with a blank and _ goes on to the next line", () => {
    check("source.vba", [
        [[`x = 1 ' a _`,
          `......ccccc`],
         [`"b" _  `,
          `ccccccc`],
         [`"c"`,
          `ccc`],
         [`x = "d"`,
          `....ss.`]],
        [[`Rem a _`,
          `ccccccc`],
         [`"b"`,
          `ccc`],
         [`x = "d"`,
          `....ss.`]],
        // no blank before the _
        [[`' a_`,
          `cccc`],
         [`x = "d"`,
          `....ss.`]],
    ]);
});

test("in VBA a Rem statement may follow a line number", () => {
    check("source.vba", [
        [[`10 Rem "`,
          `...ccccc`]],
    ]);
});

test("in VBScript a comment ends with its line, whatever ends it", () => {
    check("source.vbscript", [
        [[`x = 1 ' a _`,
          `......ccccc`],
         [`x = "d"`,
          `....ss.`]],
        [[`Rem a _`,
          `ccccccc`],
         [`x = "d"`,
          `....ss.`]],
    ]);
});

test("a string's closing quote is in the string's scope, which colours it, while VS Code reads it as code", () => {
    for (const [scopeName, line] of [["source.vba", `"a"`], ["source.vbscript", `"a"`]]) {
        const [scopes] = scopesOf(scopeName, [line]);

        assert.ok(scopes[2].includes("string.quoted.double.vba"), scopeName);
        assert.ok(!scopes[2].some(scope => scope.startsWith("meta.embedded")), scopeName);
        assert.deepEqual(masksOf(scopeName, [line]), ["ss."], scopeName);
    }
});

test("a pair closes in code and not inside a string or a comment", () => {
    const closes = [`x = ‸`, `f(‸)`, `x = "a" & ‸`, `x = "a"‸`, `x = "say "‸`, `x = [‸]`, `x.Rem ‸`];
    const does_not = [`x = "‸`, `x = "a‸"`, `x = "a‸`, `x = "say ""‸`, `"ab.‸`, `' ‸`, `'‸`, `x = 1 ' a‸`, `Rem ‸`, `Rem‸`];
    for (const scopeName of ["source.vba", "source.vbscript"]) {
        for (const line of closes) {
            assert.equal(pairsAt(scopeName, line), true, line);
        }
        for (const line of does_not) {
            assert.equal(pairsAt(scopeName, line), false, line);
        }
    }
});
