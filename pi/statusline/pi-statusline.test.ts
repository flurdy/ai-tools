import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import piStatusline, { abbrevPath, CLAUDE_QUOTA_REFRESH_MS, CLAUDE_QUOTA_STALE_MS, CLAUDE_QUOTA_TIMEOUT_MS } from "./pi-statusline.ts";

type Handler = (event: any, context: any) => unknown;

function registeredHandlers(): Map<string, Handler> {
	const handlers = new Map<string, Handler>();
	piStatusline({
		on(event: string, handler: Handler) {
			handlers.set(event, handler);
		},
		getSessionName() {
			return "layout-test-session";
		},
	} as never);
	return handlers;
}

function model(provider = "openrouter") {
	return {
		provider,
		id: "openai/statusline-integration-test",
		cost: { input: 3 },
	};
}

function context(sessionId: string, tokens: number | null, notifications: string[], activeModel = model()) {
	return {
		model: activeModel,
		getContextUsage: () => ({ tokens, contextWindow: 1_000_000, percent: tokens === null ? null : tokens / 10_000 }),
		sessionManager: { getSessionId: () => sessionId },
		ui: { notify: (message: string) => notifications.push(message) },
	};
}

test("abbreviates paths against the distrobox host home before HOME", (t) => {
	const env = { HOME: process.env.HOME, DISTROBOX_HOST_HOME: process.env.DISTROBOX_HOST_HOME };
	t.after(() => {
		for (const [key, value] of Object.entries(env)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});
	process.env.HOME = "/home/ivar/Code/disney/home";
	delete process.env.DISTROBOX_HOST_HOME;
	assert.equal(abbrevPath("/home/ivar/Code/disney/hello-zio"), "/hom/iva/Cod/dis/hello-zio");
	process.env.DISTROBOX_HOST_HOME = "/home/ivar";
	assert.equal(abbrevPath("/home/ivar/Code/disney/hello-zio"), "~/Cod/dis/hello-zio");
});

test("wires manual model selection to a visible OpenRouter warning", () => {
	const notifications: string[] = [];
	const handlers = registeredHandlers();
	const selectedModel = model();

	handlers.get("model_select")?.(
		{ model: selectedModel, previousModel: undefined, source: "set" },
		context("integration-model-select", 500_000, notifications, selectedModel),
	);

	assert.equal(notifications.length, 1);
	assert.match(notifications[0] ?? "", /OpenRouter cost warning/);
});

test("includes a submitted prompt when it crosses the first-request threshold", () => {
	const notifications: string[] = [];
	const handlers = registeredHandlers();

	handlers.get("before_agent_start")?.(
		{ prompt: "four", images: undefined, systemPrompt: "", systemPromptOptions: {} },
		context("integration-prompt", 499_999, notifications),
	);

	assert.equal(notifications.length, 1);
	assert.match(notifications[0] ?? "", /500,000 context tokens/);
});

test("wires continuing turns to threshold crossing without tool-loop spam", () => {
	const notifications: string[] = [];
	const handlers = registeredHandlers();
	const turn = handlers.get("turn_start");

	turn?.({ turnIndex: 0, timestamp: 0 }, context("integration-turn", 499_999, notifications));
	turn?.({ turnIndex: 1, timestamp: 1 }, context("integration-turn", 500_000, notifications));
	turn?.({ turnIndex: 2, timestamp: 2 }, context("integration-turn", 500_000, notifications));

	assert.equal(notifications.length, 1);
});

type Footer = { render(width: number): string[]; dispose(): void };

type FooterControls = { selectModel(provider: string): void; setProvider(provider: string): void };
type FooterOptions = {
	provider?: string; modelId?: string; codexBin?: string; quotaEnabled?: boolean; claudeQuotaMode?: "auto" | "0" | "1";
	cwd?: string; divergenceEnabled?: boolean; branch?: string | null;
	/** Shared account-quota cache directory; each footer gets a private temporary one by default. */
	quotaCacheDir?: string;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plainLines = (lines: string[]) => stripVTControlCharacters(lines.join("\n"));

async function waitFor(check: () => boolean): Promise<void> {
	const deadline = Date.now() + 3000;
	while (!check()) {
		if (Date.now() >= deadline) throw new Error("Timed out waiting for footer refresh");
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

async function withFooter(
	run: (footer: Footer, statuses: Map<string, string>, controls: FooterControls) => void | Promise<void>,
	options: FooterOptions = {},
) {
	let footerFactory: any;
	let component: Footer | undefined;
	const statuses = new Map<string, string>();
	const environment = [
		"PI_STATUSLINE_K8S_CONTEXT",
		"PI_STATUSLINE_CODEX_QUOTA",
		"PI_STATUSLINE_CLAUDE_QUOTA",
		"PI_STATUSLINE_OPENROUTER_CREDITS",
		"PI_STATUSLINE_BEADS",
		"PI_STATUSLINE_GIT_DIVERGENCE",
		"PI_STATUSLINE_PR",
		"PI_STATUSLINE_GUARD_EMOJI",
		"PI_STATUSLINE",
		"PI_STATUSLINE_CODEX_BIN",
		"PI_STATUSLINE_CODEX_QUOTA_TTL",
		"PI_STATUSLINE_CODEX_QUOTA_STALE",
		"PI_STATUSLINE_CODEX_QUOTA_TIMEOUT",
		"PI_STATUSLINE_QUOTA_CACHE_DIR",
	] as const;
	const previous = new Map(environment.map((name) => [name, process.env[name]]));
	for (const name of environment.slice(0, 7)) process.env[name] = "0";
	const quotaCacheDir = options.quotaCacheDir ?? await mkdtemp(join(tmpdir(), "pi-footer-quota-cache-"));
	process.env.PI_STATUSLINE_QUOTA_CACHE_DIR = quotaCacheDir;
	process.env.PI_STATUSLINE_GUARD_EMOJI = "1";
	process.env.PI_STATUSLINE_CODEX_QUOTA_TTL = "300000";
	process.env.PI_STATUSLINE_CODEX_QUOTA_STALE = "900000";
	process.env.PI_STATUSLINE_CODEX_QUOTA_TIMEOUT = "2000";
	if (options.codexBin) process.env.PI_STATUSLINE_CODEX_BIN = options.codexBin;
	if (options.quotaEnabled) process.env.PI_STATUSLINE_CODEX_QUOTA = "1";
	if (options.claudeQuotaMode === "auto") delete process.env.PI_STATUSLINE_CLAUDE_QUOTA;
	if (options.claudeQuotaMode === "1") process.env.PI_STATUSLINE_CLAUDE_QUOTA = "1";
	if (options.divergenceEnabled) process.env.PI_STATUSLINE_GIT_DIVERGENCE = "1";
	let renders = 0;
	const handlers = registeredHandlers();
	try {
		const ctx = {
			cwd: options.cwd ?? "/tmp",
			mode: "tui",
			model: { provider: options.provider ?? "test", id: options.modelId ?? "model", contextWindow: 1000 },
			getContextUsage: () => ({ tokens: 0 }),
			sessionManager: { getBranch: () => [], getSessionId: () => "footer-test" },
			ui: {
				setWidget() {},
				setFooter(factory: any) { footerFactory = factory; },
			},
		};
		await handlers.get("session_start")?.({}, ctx);
		assert.ok(footerFactory);
		component = footerFactory(
			{ requestRender() { renders++; } },
			{
				fg: (tone: string, text: string) => `\x1b[${tone === "dim" ? "2" : "32"}m${text}\x1b[0m`,
				bold: (text: string) => `\x1b[1m${text}\x1b[0m`,
			},
			{
				getGitBranch: () => options.branch === undefined ? "feature/statusline-layout-test" : options.branch,
				getExtensionStatuses: () => statuses,
				onBranchChange: () => () => undefined,
			},
		);
		assert.ok(component);
		const sources = Number(Boolean(options.quotaEnabled)) + Number(process.env.PI_STATUSLINE_CLAUDE_QUOTA !== "0");
		if (sources > 0) await waitFor(() => renders >= sources);
		await run(component, statuses, {
			setProvider(provider) { ctx.model.provider = provider; },
			selectModel(provider) {
				ctx.model.provider = provider;
				handlers.get("model_select")?.({ model: ctx.model, source: "set" }, ctx);
			},
		});
	} finally {
		component?.dispose();
		for (const [name, value] of previous) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		if (!options.quotaCacheDir) await rm(quotaCacheDir, { recursive: true, force: true });
	}
}

test("renders cached per-repository divergence in both layouts without a root branch", async () => {
	const directory = await mkdtemp(join(tmpdir(), "pi-workspace-footer-"));
	const previousPath = process.env.PATH;
	try {
		for (const name of [".git", ".beads", "repos", "infrastructure"]) await mkdir(join(directory, name));
		for (const name of ["workspace.json", "README.md", "AGENTS.md", "Makefile"]) await writeFile(join(directory, name), "");
		const payload = {
			version: 1,
			repositories: [{ repository: "workspace", path: ".", ahead: 1, behind: 0 }, { repository: "member", path: "repos/member", ahead: 4, behind: 2 }],
			successfulSources: 2, unavailableSources: 1, diagnostics: ["unavailable"],
		};
		await writeFile(join(directory, "project-workspace"), `#!/usr/bin/env node\nif (process.argv[2] !== 'git-counts') process.exit(2);\nsetTimeout(()=>console.log(${JSON.stringify(JSON.stringify(payload))}), 600);\n`, { mode: 0o700 });
		process.env.PATH = `${directory}:${previousPath ?? ""}`;
		await withFooter(async (footer) => {
			const first = stripVTControlCharacters(footer.render(240).join("\n"));
			assert.doesNotMatch(first, /⇡1 ⇡4/);
			await waitFor(() => stripVTControlCharacters(footer.render(240).join("\n")).includes("⇡1 ⇡4 ⇣2 ⚠1"));
			for (const layout of ["compact", "table"]) {
				process.env.PI_STATUSLINE = layout;
				for (const width of [1, 30, 80, 240]) {
					const lines = footer.render(width);
					assert.ok(lines.every(line => visibleWidth(line) <= width));
					const plain = stripVTControlCharacters(lines.join("\n"));
					if (width === 240) assert.match(plain, /⇡1 ⇡4 ⇣2 ⚠1/);
					assert.doesNotMatch(plain, /⇡5|repos\/member|/);
				}
			}
		}, { cwd: directory, branch: null, divergenceEnabled: true });
	} finally {
		if (previousPath === undefined) delete process.env.PATH;
		else process.env.PATH = previousPath;
		await rm(directory, { recursive: true, force: true });
	}
});

function verifyLayouts(footer: Footer, expectedGuard: string) {
	for (const layout of ["compact", "table"]) {
		process.env.PI_STATUSLINE = layout;
		for (const width of [1, 8, 20, 30, 80, 120, 180]) {
			const lines = footer.render(width);
			assert.ok(lines.every((line) => visibleWidth(line) <= width), `${layout} at ${width}`);
			if (layout === "table" && width === 180) {
				assert.equal(lines.length, 5);
				assert.equal(new Set(lines.map(visibleWidth)).size, 1);
			}
			if (layout === "compact" || width === 30) assert.equal(lines.length, 1);
			const plain = stripVTControlCharacters(lines.join("\n"));
			assert.doesNotMatch(plain, /leases:|api, web|🔒cwd|\x00|\x9b/);
			if (width >= 30) {
				const cells = plain.split(/[│\n]/).map((cell) => cell.trim());
				assert.equal(cells.filter((cell) => cell === expectedGuard).length, 1, `${layout} at ${width}: ${plain}`);
			}
		}
	}
}

for (const emojiEnabled of [true, false]) {
	for (const count of [1, 2, 32]) {
		test(`unifies ${count} worktree leases in emoji=${emojiEnabled} layouts`, () => withFooter((footer, statuses) => {
			process.env.PI_STATUSLINE_GUARD_EMOJI = emojiEnabled ? "1" : "0";
			statuses.set("session-mode", "\x1b[32mimplement\x1b[0m");
			statuses.set("session-mode-leases", `\x1b[32mleases:${count} api, web\x00\x9b\x1b[0m`);
			const suffix = count > 1 ? String(count) : "";
			verifyLayouts(footer, emojiEnabled ? `🔒${suffix}` : `implement${suffix ? ` ${suffix}` : ""}`);
		}));
	}
}

test("renders the Nerd Font Kubernetes glyph with spacing in both layouts", () => withFooter(async (footer) => {
	const directory = await mkdtemp(join(tmpdir(), "pi-statusline-k8s-"));
	const previousPath = process.env.PATH;
	try {
		await writeFile(join(directory, "kubectl"), '#!/bin/sh\nprintf "fixture-context\\n"\n', { mode: 0o700 });
		process.env.PATH = `${directory}:${previousPath ?? ""}`;
		process.env.PI_STATUSLINE_K8S_CONTEXT = "1";
		for (const layout of ["compact", "table"]) {
			process.env.PI_STATUSLINE = layout;
			for (const width of [1, 30, 80, 120, 180, 240]) {
				const lines = footer.render(width);
				assert.ok(lines.every((line) => visibleWidth(line) <= width), `${layout} at ${width}`);
				const plain = stripVTControlCharacters(lines.join("\n"));
				assert.doesNotMatch(plain, /\u2638|\uFE0E/);
				if (width === 240) {
					assert.ok(plain.includes("\u{F10FE} fixture-context"));
					assert.equal(lines.length, layout === "table" ? 5 : 1);
					if (layout === "table") assert.equal(new Set(lines.map(visibleWidth)).size, 1);
				}
			}
		}
	} finally {
		if (previousPath === undefined) delete process.env.PATH;
		else process.env.PATH = previousPath;
		await rm(directory, { recursive: true, force: true });
	}
}));

test("keeps non-implement states distinct without persistent lease or occupancy cells", () => withFooter((footer, statuses) => {
	statuses.set("session-mode-leases", "leases:32 api, web");
	for (const [state, emoji] of [["acquiring", "⏳"], ["lazy", "💤"], ["plan", "🔍"], ["conflict", "⛔"], ["lost", "💥"], ["unguarded", "🚨"]]) {
		statuses.set("session-mode", `\x1b[31m${state}\x1b[0m`);
		process.env.PI_STATUSLINE_GUARD_EMOJI = "1";
		verifyLayouts(footer, emoji!);
		process.env.PI_STATUSLINE_GUARD_EMOJI = "0";
		verifyLayouts(footer, state!);
	}
}));

test("updates the unified cell as scopes change and disappear", () => withFooter((footer, statuses) => {
	statuses.set("session-mode", "implement");
	for (const [scopes, guard] of [["leases:2 api, web", "🔒2"], ["leases:1 child", "🔒"], ["leases:0", "✅"], ["invalid", "✅"], ["", "✅"]]) {
		statuses.set("session-mode-leases", scopes!);
		verifyLayouts(footer, guard!);
	}
	statuses.delete("session-mode");
	statuses.delete("session-mode-leases");
	assert.doesNotMatch(footer.render(180).join("\n"), /🔒|✅|leases:/);
}));

for (const [provider, modelId, label] of [
	["openai-codex", "gpt-6.1-sol", "Sol 6.1"],
	["openrouter", "openai/gpt-6.1-sol-pro", "OR Sol 6.1+"],
	["anthropic", "claude-sonnet-5-5", "Sonnet 5.5"],
	["anthropic", "claude-opus-5.5", "Opus 5.5"],
	["anthropic", "claude-fable-5-1", "Fable 5.1"],
	["anthropic", "claude-haiku-4-5", "Haiku 4.5"],
]) {
	test(`renders ${label} in compact and table footers without overflow`, () => withFooter((footer) => {
		for (const layout of ["compact", "table"]) {
			process.env.PI_STATUSLINE = layout;
			for (const width of [1, 8, 20, 30, 80, 120, 180, 240]) {
				const lines = footer.render(width);
				assert.ok(lines.every((line) => visibleWidth(line) <= width), `${layout} at ${width}`);
				if (width === 240) {
					assert.equal(lines.length, layout === "table" ? 5 : 1);
					const cells = stripVTControlCharacters(lines.join("\n")).split(/[│\n]/).map((cell) => cell.trim());
					assert.equal(cells.filter((cell) => cell === label).length, 1);
				}
			}
		}
	}, { provider, modelId }));
}

/** Critical weekly usage by default, so credit tests exercise the visible-suffix path. */
function rateLimits(credits: unknown, weekly = true, resetsAt = Math.floor(Date.now() / 1000) + 3600, usedPercent = 80) {
	return { result: { rateLimits: {
		primary: weekly ? { usedPercent, windowDurationMins: 10080, resetsAt } : null,
		secondary: null,
		credits,
	} } };
}

async function withCodexServer(
	response: unknown,
	run: (binary: string, reply: (value: unknown) => Promise<void>, methods: () => Promise<string[]>) => Promise<void>,
) {
	const directory = await mkdtemp(join(tmpdir(), "pi-footer-credits-"));
	const binary = join(directory, "codex");
	const responseFile = join(directory, "response.json");
	const log = join(directory, "requests");
	try {
		await writeFile(log, "");
		const reply = (value: unknown) => writeFile(responseFile, JSON.stringify(value));
		await reply(response);
		await writeFile(binary, `#!/usr/bin/env node
const { readFileSync, appendFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  appendFileSync(${JSON.stringify(log)}, request.method + "\\n");
  if (request.method === "initialize") {
    console.log(JSON.stringify({ id: request.id, result: {} }));
  } else if (request.method === "account/rateLimits/read") {
    console.log(JSON.stringify({ id: request.id, ...JSON.parse(readFileSync(${JSON.stringify(responseFile)}, "utf8")) }));
  }
});
`, { mode: 0o700 });
		await run(binary, reply, async () => (await readFile(log, "utf8")).trim().split("\n").filter(Boolean));
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

function verifyCreditLayouts(footer: Footer, creditText: string) {
	for (const layout of ["compact", "table"]) {
		process.env.PI_STATUSLINE = layout;
		const lines = footer.render(240);
		assert.equal(lines.length, layout === "table" ? 5 : 1);
		const rendered = lines.join("\n");
		const plain = plainLines(lines);
		assert.equal(/GPT[^│]* · (\S+ cr)/.exec(plain)?.[1], creditText, plain);
		assert.ok(rendered.includes(`\x1b[32m${creditText}\x1b[0m`), rendered);
		assert.doesNotMatch(plain, /Codex credits|Codex \$/);
		for (const width of [1, 20, 80, 120, 180, 240]) {
			assert.ok(footer.render(width).every((line) => visibleWidth(line) <= width), `${layout} at ${width}`);
		}
	}
}

const codexOptions = (binary: string, provider = "openai-codex") => ({ provider, modelId: "gpt-6.1-sol", codexBin: binary, quotaEnabled: true });

test("renders Codex credits from one cached lookup and never refreshes on model switches", async () => {
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "12.500" }), async (binary, _reply, methods) => {
		await withFooter(async (footer, _statuses, controls) => {
			verifyCreditLayouts(footer, "13 cr");
			assert.match(plainLines(footer.render(240)), /Sol 6\.1/);
			for (const provider of ["anthropic", "openrouter", "pi-claude-cli", "openai-codex"]) {
				controls.selectModel(provider);
				verifyCreditLayouts(footer, "13 cr");
			}
			await sleep(200);
			assert.deepEqual(await methods(), ["initialize", "initialized", "account/rateLimits/read"]);
		}, codexOptions(binary));
	});
});

test("hides credits while weekly usage is ordinary, in both layouts and at every width", async () => {
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "12.500" }, true, undefined, 40), async (binary) => {
		await withFooter((footer) => {
			for (const layout of ["compact", "table"]) {
				process.env.PI_STATUSLINE = layout;
				for (const width of [80, 120, 180, 240]) {
					const plain = plainLines(footer.render(width));
					assert.doesNotMatch(plain, /\bcr\b|∞/, `${layout} at ${width}`);
				}
				assert.match(plainLines(footer.render(240)), /GPT ▮▮▯▯▯/, layout);
			}
		}, codexOptions(binary));
	});
});

test("renders unlimited and zero credits beside a critical weekly gauge, never without one", async () => {
	for (const [credits, text] of [
		[{ hasCredits: false, unlimited: true, balance: null }, "∞ cr"],
		[{ hasCredits: true, unlimited: false, balance: "0.00" }, "0 cr"],
	] as const) {
		await withCodexServer(rateLimits(credits), async (binary) => {
			await withFooter((footer) => verifyCreditLayouts(footer, text), codexOptions(binary));
		});
	}
	for (const credits of [{ hasCredits: true, unlimited: false, balance: "8" }, null]) {
		await withCodexServer(rateLimits(credits, false), async (binary) => {
			await withFooter((footer) => {
				const plain = plainLines(footer.render(240));
				assert.match(plain, /GPT \?/, plain);
				assert.doesNotMatch(plain, /\bcr\b|∞/);
			}, codexOptions(binary));
		});
	}
});

test("shows an expired weekly window as unknown without credits and hides malformed credits", async () => {
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "8" }, true, 1), async (binary) => {
		await withFooter((footer) => {
			const plain = plainLines(footer.render(240));
			assert.match(plain, /GPT \?/, plain);
			assert.doesNotMatch(plain, /\bcr\b|∞/);
		}, codexOptions(binary));
	});
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "NaN" }), async (binary) => {
		await withFooter((footer) => {
			const plain = plainLines(footer.render(240));
			assert.doesNotMatch(plain, /\bcr\b|∞|NaN/);
			assert.match(plain, /GPT [▮▯]+/);
		}, codexOptions(binary));
	});
});

test("hides credits on initial failure and shows GPT as unknown", async () => {
	await withCodexServer({ error: { code: -1, message: "offline" } }, async (binary) => {
		await withFooter((footer) => {
			assert.match(plainLines(footer.render(240)), /GPT \?/);
			assert.doesNotMatch(footer.render(240).join("\n"), /\bcr\b|∞/);
		}, codexOptions(binary, "anthropic"));
	});
});

test("looks up Codex quota for every provider and makes no lookup when disabled", async () => {
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "8" }), async (binary, _reply, methods) => {
		await withFooter(async (footer) => {
			await sleep(200);
			assert.doesNotMatch(footer.render(240).join("\n"), /\bcr\b|∞|GPT/);
		}, { ...codexOptions(binary), quotaEnabled: false });
		assert.deepEqual(await methods(), []);
		for (const provider of ["anthropic", "openrouter", "openai"]) {
			await withFooter((footer) => verifyCreditLayouts(footer, "8 cr"), codexOptions(binary, provider));
		}
		assert.equal((await methods()).filter((method) => method === "account/rateLimits/read").length, 3);
	});
});

async function withFakeClaude(run: (invocations: () => Promise<number>) => Promise<void>, panel?: string): Promise<void> {
	const directory = await mkdtemp(join(tmpdir(), "pi-footer-claude-"));
	const log = join(directory, "invocations");
	const fixture = new URL("../quota/fixtures/claude-usage-2.1.302.json", import.meta.url);
	const previousPath = process.env.PATH;
	try {
		await writeFile(log, "");
		await writeFile(join(directory, "claude"), `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(log)}, "usage\\n");
const result = JSON.parse(fs.readFileSync(${JSON.stringify(fileURLToPath(fixture))}, "utf8"));
const panel = ${JSON.stringify(panel)};
if (panel !== undefined) result.result = panel;
process.stdout.write(JSON.stringify(result));
`, { mode: 0o700 });
		process.env.PATH = `${directory}:${previousPath ?? ""}`;
		await run(async () => (await readFile(log, "utf8")).split("\n").filter(Boolean).length);
	} finally {
		if (previousPath === undefined) delete process.env.PATH;
		else process.env.PATH = previousPath;
		await rm(directory, { recursive: true, force: true });
	}
}

test("shows GPT and Claude account quotas together, independent of the active model", async () => {
	await withCodexServer(rateLimits({ hasCredits: true, unlimited: false, balance: "12.500" }), async (binary, _reply, methods) => {
		await withFakeClaude(async (invocations) => {
			await withFooter(async (footer, statuses, controls) => {
				process.env.PI_STATUSLINE = "compact";
				const compact = plainLines(footer.render(300));
				const quotas = /GPT ▮▮▮▮▯ 1d · 13 cr │ Claude 5h ▮▯▯▯▯ · wk ▮▮▮▯▯ \d+d/;
				assert.match(compact, quotas, compact);
				assert.match(compact, /▯{5} ctx/);
				assert.doesNotMatch(compact, /\d\d:\d\d/);
				process.env.PI_STATUSLINE = "table";
				const table = plainLines(footer.render(300));
				assert.match(table, quotas, table);
				assert.match(table, /▯{5} ctx/);
				assert.doesNotMatch(table, /\d+%|\d\d:\d\d/);
				assert.ok(visibleWidth(table.split("\n")[3] ?? "") < 160, table);
				assert.doesNotMatch(table.split("\n")[3] ?? "", /│ \d\d:\d\d │/);
				// Countdowns go first, then the gauges shrink from five blocks to three.
				const plainQuotas = /GPT ▮▮▮▮▯ · 13 cr │ Claude 5h ▮▯▯▯▯ · wk ▮▮▮▯▯(?! \d)/;
				const smallerQuotas = /GPT ▮▮▮ · 13 cr │ Claude 5h ▮▯▯ · wk ▮▮▯(?! \d)/;
				const tighter = (lines: string[]) => footer.render(visibleWidth(lines[0] ?? "") - 1);
				const plainTable = tighter(footer.render(300));
				const tightTable = tighter(plainTable);
				for (const [lines, expected] of [[plainTable, plainQuotas], [tightTable, smallerQuotas]] as const) {
					assert.equal(lines.length, 5);
					assert.match(plainLines(lines), expected);
				}
				assert.ok(tightTable.every(line => visibleWidth(line) < visibleWidth(plainTable[0] ?? "")));
				assert.match(plainLines(plainTable), /▯{5} ctx/);
				assert.match(plainLines(tightTable), /▯{3} ctx/);
				process.env.PI_STATUSLINE = "compact";
				const plainLine = tighter(footer.render(300));
				assert.match(plainLines(plainLine), plainQuotas);
				assert.match(plainLines(plainLine), /▯{5} ctx/);
				const tightLine = plainLines(tighter(plainLine));
				assert.match(tightLine, smallerQuotas);
				assert.match(tightLine, /▯{3} ctx/);
				assert.match(tightLine, /layout-test-session/);
				assert.match(tightLine, /feature\/statusline-layout-test/);
				statuses.set("session-mode", "plan");
				verifyLayouts(footer, "🔍");
				process.env.PI_STATUSLINE = "compact";
				const narrow = plainLines(footer.render(130));
				assert.match(narrow, /🔍.*ctx.*GPT.*Claude 5h.*feature\/statusline-layout-test/, narrow);
				assert.match(narrow, smallerQuotas);
				for (const provider of ["openai-codex", "pi-claude-cli", "openrouter"]) controls.selectModel(provider);
				await sleep(200);
				assert.equal((await methods()).filter((method) => method === "account/rateLimits/read").length, 1);
				assert.equal(await invocations(), 1);
			}, { ...codexOptions(binary, "anthropic"), claudeQuotaMode: "auto" });
		});
	});
});

test("honours the Claude quota override in both footer layouts without hiding turn limits", async () => {
	const panel = "You are currently using your subscription to power your Claude Code usage\n\nWhat's contributing to your usage?";
	await withFakeClaude(async (invocations) => {
		for (const [index, claudeQuotaMode] of (["0", "auto", "1"] as const).entries()) {
			await withFooter((footer, statuses) => {
				statuses.set("claude-rate-limit", claudeStatus({ status: "rejected", utilization: null }));
				for (const layout of ["compact", "table"]) {
					const cells = claudeCells(footer, layout);
					assert.equal(cells.includes("Claude ?"), claudeQuotaMode === "1");
					assert.ok(cells.includes("Claude turn 5h limit"));
				}
			}, { claudeQuotaMode, provider: "pi-claude-cli" });
			assert.equal(await invocations(), index);
		}
	}, panel);
});

test("polls Claude account usage every 15 minutes and dims it only after a missed refresh", () => {
	assert.equal(CLAUDE_QUOTA_REFRESH_MS, 15 * 60_000);
	assert.ok(CLAUDE_QUOTA_STALE_MS > CLAUDE_QUOTA_REFRESH_MS + CLAUDE_QUOTA_TIMEOUT_MS);
});

test("concurrent footers share one Claude lookup through the host cache", async () => {
	const quotaCacheDir = await mkdtemp(join(tmpdir(), "pi-footer-shared-quota-"));
	try {
		await withFakeClaude(async (invocations) => {
			await withFooter(async (first) => {
				assert.match(plainLines(first.render(300)), /Claude 5h ▮▯▯▯▯ · wk ▮▮▮▯▯/);
				await withFooter((second) => {
					assert.match(plainLines(second.render(300)), /Claude 5h ▮▯▯▯▯ · wk ▮▮▮▯▯/);
				}, { claudeQuotaMode: "auto", quotaCacheDir });
				assert.equal(await invocations(), 1);
			}, { claudeQuotaMode: "auto", quotaCacheDir });
		});
	} finally {
		await rm(quotaCacheDir, { recursive: true, force: true });
	}
});

function claudeStatus(fields: Record<string, unknown> = {}): string {
	return JSON.stringify({
		status: "allowed_warning",
		resetsAt: Math.floor(Date.now() / 1000) + 3600,
		rateLimitType: "five_hour",
		isUsingOverage: false,
		utilization: 0.62,
		observedAt: Math.floor(Date.now() / 1000),
		...fields,
	});
}

function claudeCells(footer: Footer, layout: string): string[] {
	process.env.PI_STATUSLINE = layout;
	for (const width of [1, 20, 80, 120, 180, 240]) {
		assert.ok(footer.render(width).every((line) => visibleWidth(line) <= width), `${layout} at ${width}`);
	}
	const lines = footer.render(240);
	assert.equal(lines.length, layout === "table" ? 5 : 1);
	return stripVTControlCharacters(lines.join("\n")).split(/[│\n]/).map((cell) => cell.trim());
}

const CLAUDE_QUOTA_CELL = /Claude turn|(?:^|\s)(?:5h|Wk|Extra)(?:\s|$)|▮|>100%|· extra/;

test("renders the reported Claude window with its bar in both layouts", () => withFooter((footer, statuses) => {
	statuses.set("claude-rate-limit", claudeStatus());
	const compact = claudeCells(footer, "compact");
	assert.ok(compact.includes("Claude turn 5h ▮▮▮▮▯"), compact.join(" | "));
	const table = claudeCells(footer, "table");
	assert.ok(table.includes("Claude turn 5h ▮▮▮▮▯"), table.join(" | "));
	assert.doesNotMatch(table.join(" | "), /\d+%|\d\d:\d\d/);
	assert.doesNotMatch(table.join(" "), /\bWk\b|GPT/);
	const fullWidth = visibleWidth(footer.render(240)[0] ?? "");
	const narrow = footer.render(fullWidth - 1);
	assert.match(plainLines(narrow), /Claude turn 5h ▮▮▯(?: │|$)/);
	assert.ok(narrow.every(line => visibleWidth(line) < fullWidth));
}, { provider: "pi-claude-cli", modelId: "claude-opus-5-5" }));

test("marks overage, extra usage and rejection, and shows a label without unknown utilization", () => withFooter((footer, statuses) => {
	statuses.set("claude-rate-limit", claudeStatus({ rateLimitType: "overage", utilization: 1.01, isUsingOverage: true }));
	assert.ok(claudeCells(footer, "compact").includes("Claude turn Extra ▮▮▮▮▮ >100% · extra"));

	statuses.set("claude-rate-limit", claudeStatus({ status: "rejected", rateLimitType: "seven_day", utilization: null }));
	const rejected = claudeCells(footer, "compact");
	assert.ok(rejected.includes("Claude turn Wk limit"), rejected.join(" | "));
	assert.doesNotMatch(rejected.filter((cell) => !cell.endsWith("ctx")).join(" "), /▮|▯/);

	statuses.set("claude-rate-limit", claudeStatus({ status: "allowed", utilization: 0 }));
	assert.ok(claudeCells(footer, "compact").includes("Claude turn 5h ▯▯▯▯▯"));
}, { provider: "pi-claude-cli", modelId: "claude-opus-5-5" }));

test("suppresses routine turn telemetry behind a fresh account snapshot but keeps limits visible", async () => {
	await withFakeClaude(async () => {
		await withFooter((footer, statuses) => {
			const compact = () => claudeCells(footer, "compact").filter((cell) => cell.startsWith("Claude"));
			statuses.set("claude-rate-limit", claudeStatus({ status: "allowed", utilization: 0.3 }));
			assert.deepEqual(compact().map((cell) => cell.split(" ").slice(0, 2).join(" ")), ["Claude 5h"]);
			statuses.set("claude-rate-limit", claudeStatus({ status: "rejected", rateLimitType: "seven_day", utilization: null }));
			assert.ok(compact().includes("Claude turn Wk limit"), compact().join(" | "));
			assert.equal(compact().length, 2);
		}, { provider: "pi-claude-cli", modelId: "claude-opus-5-5", claudeQuotaMode: "auto" });
	});
});

test("hides the Claude cell when quiet, malformed, expired, cleared or for another provider", () => withFooter((footer, statuses, controls) => {
	const hidden = () => {
		for (const layout of ["compact", "table"]) {
			const cells = claudeCells(footer, layout).filter((cell) => !/ctx$/.test(cell));
			assert.doesNotMatch(cells.join(" | "), CLAUDE_QUOTA_CELL, layout);
		}
	};
	for (const text of [
		claudeStatus({ status: "allowed", utilization: null }),
		"{not json",
		claudeStatus({ status: "mystery" }),
		claudeStatus({ resetsAt: Math.floor(Date.now() / 1000) - 1 }),
	]) {
		statuses.set("claude-rate-limit", text);
		hidden();
	}
	statuses.delete("claude-rate-limit");
	hidden();

	statuses.set("claude-rate-limit", claudeStatus());
	assert.ok(claudeCells(footer, "compact").includes("Claude turn 5h ▮▮▮▮▯"));
	for (const provider of ["anthropic", "github-copilot", "openrouter", "openai-codex"]) {
		controls.setProvider(provider);
		hidden();
	}
}, { provider: "pi-claude-cli", modelId: "claude-opus-5-5" }));
