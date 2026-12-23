// The extension's TextMate grammars run as JavaScript regular expressions: a line is tokenized with its newline, as VS Code's engine does it,
// by match and begin/end rules, captures, contentName and includes. The grammars keep to patterns both engines read the same.
import * as fs from "node:fs";

const contributed = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).contributes.grammars;
const load = name => JSON.parse(fs.readFileSync(new URL(`../syntaxes/${name}.tmLanguage.json`, import.meta.url), "utf8"));
const grammars = Object.fromEntries(["vba", "vbscript"].map(load).map(grammar => [grammar.scopeName, grammar]));

function rulesOf(patterns, grammar) {
    return patterns.flatMap(pattern => {
        if (!pattern.include) {
            return [{ rule: pattern, grammar }];
        }

        const [scope, name] = pattern.include.split("#");
        const target = scope ? grammars[scope] : grammar;
        return rulesOf([target.repository[name]], target);
    });
}

function search(source, text, from) {
    const regex = new RegExp(source, "dg");
    regex.lastIndex = from;
    return regex.exec(text);
}

// the scopes of each character of each line.
export function scopesOf(scopeName, lines) {
    const root = grammars[scopeName];
    const open = [];
    return lines.map(line => {
        const text = `${line}\n`;
        const scopes = Array.from({ length: text.length }, () => [scopeName]);
        const mark = (start, end, name) => {
            for (let index = start; name && index < end; index++) {
                scopes[index].push(name);
            }
        };
        const capture = (match, captures) => Object.entries(captures ?? {})
            .forEach(([group, { name }]) => match.indices[group] && mark(...match.indices[group], name));

        let from = 0;
        while (from < text.length) {
            const block = open.at(-1);
            let best = block && { match: search(block.rule.end, text, from), end: true };
            for (const { rule, grammar } of rulesOf((block?.rule ?? root).patterns ?? [], block?.grammar ?? root)) {
                const match = search(rule.match ?? rule.begin, text, from);
                if (match && (!best?.match || match.index < best.match.index)) {
                    best = { match, rule, grammar };
                }
            }

            const next = best?.match ? best.match.index : text.length;
            const inside = open.flatMap(({ rule }) => [rule.name, rule.contentName].filter(Boolean));
            inside.forEach(name => mark(from, next, name));
            if (!best?.match) {
                break;
            }

            const { match, rule, end } = best;
            const past = match.index + match[0].length;
            if (past === from) {
                throw new Error(`a pattern of ${scopeName} matches nothing at ${from} of: ${line}`);
            }

            const outer = open.slice(0, end ? -1 : undefined).flatMap(({ rule }) => [rule.name, rule.contentName].filter(Boolean));
            outer.forEach(name => mark(match.index, past, name));
            if (end) {
                mark(match.index, past, block.rule.name);
                open.pop();
            } else if (rule.begin) {
                mark(match.index, past, rule.name);
                capture(match, rule.beginCaptures);
                open.push({ rule, grammar: best.grammar });
            } else {
                mark(match.index, past, rule.name);
                capture(match, rule.captures);
            }

            from = past;
        }

        return scopes;
    });
}

// what VS Code reads a character as, for autoClosingPairs' notIn: the innermost scope that says, by its name or by the grammar's tokenTypes in
// package.json.
export function kindOf(scopeName, scopes) {
    const { tokenTypes = {} } = contributed.find(grammar => grammar.scopeName === scopeName);
    const kinds = scopes.map(scope => tokenTypes[scope] ?? /\b(comment|string)\b/.exec(scope)?.[1]).filter(Boolean);
    const kind = kinds.at(-1);
    return kind === "string" ? "s" : kind === "comment" ? "c" : ".";
}

// a line of s (string), c (comment) and . (code) for each line, one for each character.
export const masksOf = (scopeName, lines) =>
    scopesOf(scopeName, lines).map((scopes, index) => scopes.slice(0, lines[index].length).map(character => kindOf(scopeName, character)).join(""));

// whether VS Code closes a pair that notIn keeps out of strings and comments, typed at ‸: neither the character left of the caret nor a neutral
// one typed there may be a string's or a comment's (StandardAutoClosingPairConditional).
export function pairsAt(scopeName, marked) {
    const caret = marked.indexOf("‸");
    const line = marked.replace("‸", "");
    const before = caret === 0 ? "." : masksOf(scopeName, [line])[0][caret - 1];
    const typed = masksOf(scopeName, [`${line.slice(0, caret)}0${line.slice(caret)}`])[0][caret];
    return before === "." && typed === ".";
}
