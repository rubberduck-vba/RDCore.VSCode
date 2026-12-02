// rdc mcp answers a tool called before the workspace is loaded with "still loading" once its own wait (30 s) is over: the caller is to call again.
// mcp-check calls again on that answer, and on no other, until a total wait: what it checks is then the answer of the loaded workspace.

// the server's answer, as RDCore's AssistantToolTexts.WorkspaceLoading words it, in English and in French.
export const workspaceLoadingTexts = [
    "The workspace is still loading. Call the tool again in a moment.",
    "L'espace de travail est encore en cours de chargement. Appelez l'outil de nouveau dans un instant.",
];

// how long mcp-check waits, in all, for the workspace to load before it says so, and the pause between two calls.
export const loadingBoundMs = 300_000;
export const loadingPauseMs = 2_000;

// whether a tools/call answer is the server's "still loading", which asks to call again.
export function isWorkspaceLoading(answer) {
    const text = (answer?.result?.content ?? []).map(part => part.text ?? "").join("\n").trim();
    return answer?.result?.isError === true && workspaceLoadingTexts.includes(text);
}

// calls ask() until its answer is not "still loading", and gives that answer. No call starts once boundMs have gone by since the first one
// started: it throws instead, naming the bound. So the whole wait is at most boundMs and one call (rdc answers "still loading" in 30 s).
export async function callWhileLoading(ask, what, {
    boundMs = loadingBoundMs,
    pauseMs = loadingPauseMs,
    now = Date.now,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    onLoading = () => {},
} = {}) {
    const started = now();
    for (let calls = 1; ; calls++) {
        const answer = await ask();
        if (!isWorkspaceLoading(answer)) {
            return answer;
        }
        const waited = now() - started;
        if (waited + pauseMs >= boundMs) {
            throw new Error(`${what}: the workspace was still loading after ${boundMs / 1000} s (${calls} calls)`);
        }
        onLoading(calls, waited);
        await sleep(pauseMs);
    }
}
