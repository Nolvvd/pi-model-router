// Session features read from the conversation Pi hands to the router.
// Pure functions of `messages`: no LLM, no request rewriting.

export interface Features {
	calls: number; // assistant responses so far
	lastUsage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
	prefixTokens: number; // estimated prompt size of the next call
	failedCommands: number; // failed bash/tool results in the last 4 tool results
	failingTests: boolean; // latest test-like output reports failures
	repeatedEditPath?: string; // a file edited 3+ times
	turnsWithoutEdit: number; // assistant turns since the last edit/write
	cleanToolResults: number; // consecutive successful tool results at the end
	touchedPaths: string[]; // paths named in tool calls (read/edit/write/bash)
	toolHistoryModels: string[]; // provider/model of every earlier assistant message that made a tool call
	signalScore: number;
	signals: string[];
}

const TEST_FAIL = /(\b\d+ failed\b|FAILED|AssertionError|Traceback \(most recent call last\)|ERRORS?\b.*test)/;
const EDIT_TOOLS = new Set(["edit", "write"]);

function text(content: any): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n");
}

export function extractFeatures(messages: readonly any[]): Features {
	let calls = 0;
	let lastUsage: Features["lastUsage"];
	let lastAssistantIdx = -1;
	const editCounts = new Map<string, number>();
	const touched = new Set<string>();
	let turnsWithoutEdit = 0;
	const toolResults: { ok: boolean; name: string; out: string }[] = [];
	const toolModels = new Set<string>();

	messages.forEach((m, i) => {
		if (m.role === "assistant") {
			calls++;
			lastAssistantIdx = i;
			if (m.usage) lastUsage = { input: m.usage.input ?? 0, output: m.usage.output ?? 0, cacheRead: m.usage.cacheRead ?? 0, cacheWrite: m.usage.cacheWrite ?? 0 };
			let edited = false;
			for (const b of Array.isArray(m.content) ? m.content : []) {
				if (b?.type !== "toolCall") continue;
				if (m.provider && m.model) toolModels.add(`${m.provider}/${m.model}`);
				const a = b.arguments ?? {};
				const p = a.path ?? a.file_path ?? a.filePath;
				if (typeof p === "string") touched.add(p);
				if (typeof a.command === "string") for (const tok of a.command.split(/\s+/)) if (tok.includes("/")) touched.add(tok);
				if (EDIT_TOOLS.has(b.name)) {
					edited = true;
					if (typeof p === "string") editCounts.set(p, (editCounts.get(p) ?? 0) + 1);
				}
			}
			turnsWithoutEdit = edited ? 0 : turnsWithoutEdit + 1;
		} else if (m.role === "toolResult") {
			const out = text(m.content);
			const exitFail = /exit code[: ]+[1-9]|Command exited with code [1-9]/i.test(out);
			toolResults.push({ ok: !m.isError && !exitFail, name: m.toolName, out });
		}
	});

	// Prompt size of the next call: last reported prompt + its output + what came after it.
	let prefixTokens = 0;
	if (lastUsage) prefixTokens = lastUsage.input + lastUsage.cacheRead + lastUsage.cacheWrite + lastUsage.output;
	const after = lastAssistantIdx >= 0 ? messages.slice(lastAssistantIdx + 1) : messages;
	for (const m of after) prefixTokens += Math.ceil(JSON.stringify(m.content ?? "").length / 4);

	const recent = toolResults.slice(-4);
	const failedCommands = recent.filter((r) => !r.ok).length;
	const lastTestLike = [...toolResults].reverse().find((r) => /pytest|test|passed|failed/i.test(r.out));
	const failingTests = !!lastTestLike && TEST_FAIL.test(lastTestLike.out);
	let repeatedEditPath: string | undefined;
	for (const [p, n] of editCounts) if (n >= 3) repeatedEditPath = p;
	let cleanToolResults = 0;
	for (let i = toolResults.length - 1; i >= 0 && toolResults[i].ok; i--) cleanToolResults++;

	const signals: string[] = [];
	if (failedCommands >= 2) signals.push(`failed_commands=${failedCommands}`);
	if (failingTests) signals.push("failing_tests");
	if (repeatedEditPath) signals.push(`repeated_edit=${repeatedEditPath}`);
	if (turnsWithoutEdit >= 8) signals.push(`no_progress_turns=${turnsWithoutEdit}`);

	return {
		calls,
		lastUsage,
		prefixTokens,
		failedCommands,
		failingTests,
		repeatedEditPath,
		turnsWithoutEdit,
		cleanToolResults,
		touchedPaths: [...touched].slice(0, 200),
		toolHistoryModels: [...toolModels],
		signalScore: signals.length,
		signals,
	};
}
