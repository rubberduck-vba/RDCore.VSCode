// mcp-check's call again while rdc mcp says the workspace is still loading (scripts/mcp-loading.mjs): node --test test/
import assert from "node:assert/strict";
import { test } from "node:test";
import { callWhileLoading, isWorkspaceLoading, workspaceLoadingTexts } from "../scripts/mcp-loading.mjs";

const loading = (language = 0) => ({ result: { isError: true, content: [{ type: "text", text: workspaceLoadingTexts[language] }] } });
const answered = { result: { isError: false, content: [{ type: "text", text: "Module1.bas" }], structuredContent: { symbols: [] } } };

// a server that answers the given answers in turn, each after answerMs on a clock the test moves: no real time goes by.
function server(answers, answerMs) {
    const clock = { now: 0 };
    const server = {
        calls: 0,
        starts: [],
        pauses: [],
        ask: async () => {
            server.starts.push(clock.now);
            clock.now += answerMs;
            return answers[Math.min(server.calls++, answers.length - 1)];
        },
        options: bound => ({ boundMs: bound, pauseMs: 2_000, now: () => clock.now, sleep: async ms => { server.pauses.push(ms); clock.now += ms; } }),
        clock,
    };
    return server;
}

test("a tool answered 'still loading' is called again until it answers, and that answer is given", async () => {
    const rdc = server([loading(), loading(), answered], 30_000);

    const answer = await callWhileLoading(rdc.ask, "outline", rdc.options(300_000));

    assert.equal(answer, answered);
    assert.equal(rdc.calls, 3);
    assert.deepEqual(rdc.pauses, [2_000, 2_000]);
});

test("the French 'still loading' is called again too", async () => {
    const rdc = server([loading(1), answered], 30_000);

    assert.equal(await callWhileLoading(rdc.ask, "outline", rdc.options(300_000)), answered);
    assert.equal(rdc.calls, 2);
});

test("any other refusal is given at once, not called again", async () => {
    const refused = { result: { isError: true, content: [{ type: "text", text: "No module 'Nowhere.bas' in the workspace." }] } };
    const rdc = server([refused, answered], 1_000);

    assert.equal(await callWhileLoading(rdc.ask, "outline", rdc.options(300_000)), refused);
    assert.equal(rdc.calls, 1);
    assert.equal(isWorkspaceLoading(refused), false);
});

test("a workspace still loading at the bound fails with the bound named, and no call starts past it", async () => {
    const rdc = server([loading()], 30_000);

    await assert.rejects(callWhileLoading(rdc.ask, "outline {\"path\":\"Module1.bas\"}", rdc.options(300_000)),
        /^Error: outline \{"path":"Module1\.bas"\}: the workspace was still loading after 300 s \(10 calls\)$/);
    // a call of 30 s, then a pause of 2 s: the tenth call starts at 288 s, and an eleventh would start at 322 s, past the bound.
    assert.equal(rdc.calls, 10);
    assert.equal(rdc.starts.at(-1), 288_000);
});
