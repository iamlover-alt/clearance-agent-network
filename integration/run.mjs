#!/usr/bin/env node
/**
 * Non-interactive preset runner. Emits one Gateway contract v1 JSON object
 * on stdout. Logs go to stderr. It only writes local handoff files; it does
 * not call vendors, publish, deploy, or wire to the Gateway.
 *
 *   node integration/run.mjs --preset site --brief brief.txt --out out/site-run
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AGENT_BY_ID, PRESETS, buildRepo, runChain, RunError } from "./index.mjs";

export const SCHEMA_VERSION = "1";

export const EXIT_CODES = {
    completed: 0,
    failed: 1,
    not_executed: 2,
    awaiting_approval: 3,
    blocked_consent: 4,
};

function help() {
    return `Usage:
  node integration/run.mjs --preset <name> --brief <file> --out <dir>
  node integration/run.mjs --agents id,id --brief <file> --out <dir>
  node integration/run.mjs --preset <name> --brief <file> --dry-run

Options:
  --preset         Preset id or name (site, film, notes, song, photo, desk)
  --agents         Comma-separated catalog ids (instead of --preset)
  --brief          Path to a text file with the brief
  --out            Directory to write README.md, workflow.json, and steps/
  --commit         Optional commit label stored in the manifest
  --dry-run        Validate and plan only. Writes no artifacts. Status is not_executed.
  --consent-file   JSON file of recorded consent decisions. Consent is never assumed.
  --allow-network  Accepted for the Gateway contract. This runner never makes network calls.
  --allow-training-data-writes
                   Accepted for the Gateway contract. This runner never writes training data.
  --help           Show this help on stderr

Stdout is exactly one JSON object (schema_version "1"). Exit codes:
  0 completed, 2 not_executed, 3 awaiting_approval, 4 blocked_consent,
  1 failed or internal error.

Consent file shape: { "consents": [{ "agent_id", "decision": "granted"|"denied", "ref"? }] }.
A rights-sensitive desk stays blocked until a grant is recorded. This CLI is
non-interactive: a missing consent file blocks those desks (blocked_consent).
If a consent file is provided but has no record for the desk, the run pauses
(awaiting_approval). A recorded denial is blocked_consent.

This is the proposed Gateway contract v1. Running chains through the Gateway
is not implemented in this repository.
`;
}

function log(message) {
    process.stderr.write(`${message}\n`);
}

function nowIso() {
    return new Date().toISOString();
}

function quote(value) {
    if (/^[\w./:@-]+$/.test(value)) {
        return value;
    }
    return JSON.stringify(value);
}

function sha256(content) {
    return createHash("sha256").update(content).digest("hex");
}

function parseArgs(argv) {
    const args = {
        preset: null,
        agents: null,
        brief: null,
        out: null,
        commit: null,
        dryRun: false,
        consentFile: null,
        allowNetwork: false,
        allowTrainingDataWrites: false,
        help: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        const take = () => {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith("--")) {
                throw usageError(`missing value for ${flag}`);
            }
            i += 1;
            return value;
        };
        if (flag === "--help" || flag === "-h") {
            args.help = true;
        } else if (flag === "--preset") {
            args.preset = take();
        } else if (flag === "--agents") {
            args.agents = take().split(",").map((id) => id.trim()).filter(Boolean);
        } else if (flag === "--brief") {
            args.brief = take();
        } else if (flag === "--out") {
            args.out = take();
        } else if (flag === "--commit") {
            args.commit = take();
        } else if (flag === "--dry-run") {
            args.dryRun = true;
        } else if (flag === "--consent-file") {
            args.consentFile = take();
        } else if (flag === "--allow-network") {
            args.allowNetwork = true;
        } else if (flag === "--allow-training-data-writes") {
            args.allowTrainingDataWrites = true;
        } else {
            throw usageError(`unknown argument: ${flag}`);
        }
    }
    return args;
}

function usageError(message, code = "usage") {
    const error = new RunError(message);
    error.code = code;
    return error;
}

function resolvePreset(value) {
    const key = value.trim().toLowerCase();
    const found = PRESETS.find((item) => item.id === key || item.name.toLowerCase() === key);
    if (!found) {
        const known = PRESETS.map((item) => `${item.id} (${item.name})`).join(", ");
        throw usageError(`unknown preset "${value}". Expected one of: ${known}`, "unknown_preset");
    }
    return found;
}

function loadConsentFile(path) {
    let raw;
    try {
        raw = readFileSync(path, "utf8");
    } catch (err) {
        throw usageError(`cannot read consent file ${path}: ${err.message}`, "invalid_consent_file");
    }
    let data;
    try {
        data = JSON.parse(raw);
    } catch (err) {
        throw usageError(`consent file is not valid JSON: ${err.message}`, "invalid_consent_file");
    }
    const list = Array.isArray(data) ? data : data?.consents;
    if (!Array.isArray(list)) {
        throw usageError("consent file must be an array or { \"consents\": [ ... ] }", "invalid_consent_file");
    }
    const map = new Map();
    for (const [index, item] of list.entries()) {
        if (item === null || typeof item !== "object") {
            throw usageError(`consent entry ${index} is not an object`, "invalid_consent_file");
        }
        const id = item.agent_id ?? item.agentId;
        const decision = item.decision;
        if (typeof id !== "string" || !id.trim()) {
            throw usageError(`consent entry ${index} is missing agent_id`, "invalid_consent_file");
        }
        if (decision !== "granted" && decision !== "denied") {
            throw usageError(`consent entry for ${id} must have decision "granted" or "denied"`, "invalid_consent_file");
        }
        const ref = item.ref ?? item.consent_ref ?? null;
        if (ref !== null && typeof ref !== "string") {
            throw usageError(`consent entry for ${id} has a non-string ref`, "invalid_consent_file");
        }
        map.set(id, { decision, ref });
    }
    return map;
}

function plannedSteps(ids, consents) {
    return ids.map((id) => {
        const agent = AGENT_BY_ID[id];
        const record = consents.get(id);
        return {
            agent_id: id,
            status: "not_executed",
            requires_consent: Boolean(agent?.requiresConsent),
            consent_ref: record?.decision === "granted" ? record.ref ?? null : record?.ref ?? null,
            output_ref: null,
        };
    });
}

function decideConsent(agent, consents, consentFileProvided) {
    if (!agent.requiresConsent) {
        return { action: "run", consent_ref: null };
    }
    const record = consents.get(agent.id);
    if (record?.decision === "granted") {
        return { action: "run", consent_ref: record.ref ?? null };
    }
    if (record?.decision === "denied") {
        return {
            action: "blocked_consent",
            consent_ref: record.ref ?? null,
            error: {
                code: "consent_denied",
                message: `Consent was denied for ${agent.name} (${agent.id}). The desk was not run.`,
            },
        };
    }
    if (consentFileProvided) {
        return {
            action: "awaiting_approval",
            consent_ref: null,
            error: {
                code: "consent_missing",
                message: `No consent recorded for ${agent.name} (${agent.id}). The desk was not run.`,
            },
        };
    }
    return {
        action: "blocked_consent",
        consent_ref: null,
        error: {
            code: "consent_missing",
            message: `Consent for ${agent.name} (${agent.id}) is missing in non-interactive mode. The desk was not run.`,
        },
    };
}

function writePackage(outDir, files) {
    const artifacts = [];
    for (const file of files) {
        const path = join(outDir, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.content);
        artifacts.push({ path: file.path, sha256: sha256(file.content) });
    }
    return artifacts;
}

function execute(argv) {
    const started_at = nowIso();
    const run_id = randomUUID();
    const base = {
        schema_version: SCHEMA_VERSION,
        run_id,
        preset: null,
        status: "not_executed",
        steps: [],
        artifacts: [],
        started_at,
        finished_at: nowIso(),
        error: null,
    };

    const finish = (partial) => {
        const result = { ...base, ...partial, started_at, finished_at: nowIso() };
        if (!Object.prototype.hasOwnProperty.call(partial, "error") && !partial.error) {
            result.error = partial.error ?? null;
        }
        return result;
    };

    const args = parseArgs(argv);
    if (args.help) {
        log(help());
        return finish({
            status: "not_executed",
            error: { code: "usage", message: "Help requested." },
        });
    }

    if (args.allowNetwork || args.allowTrainingDataWrites) {
        log("This runner never makes network calls or training-data writes. Those flags do not enable vendor calls here.");
    }

    if (!args.brief) {
        throw usageError("--brief is required.\n" + help());
    }
    if (!args.dryRun && !args.out) {
        throw usageError("--out is required unless --dry-run is set.\n" + help());
    }
    if (!args.preset && !args.agents) {
        throw usageError("provide --preset or --agents.\n" + help());
    }
    if (args.preset && args.agents) {
        throw usageError("use --preset or --agents, not both");
    }

    const preset = args.preset ? resolvePreset(args.preset) : null;
    base.preset = preset ? preset.id : null;
    const ids = preset ? preset.agents : args.agents;

    // Validate ids and brief up front so failures stay not_executed
    // (unknown ids, empty brief, cap) before any desk runs.
    const briefPath = resolve(args.brief);
    let brief;
    try {
        brief = readFileSync(briefPath, "utf8");
    } catch (err) {
        throw usageError(`cannot read brief file ${briefPath}: ${err.message}`, "invalid_brief");
    }

    let consents = new Map();
    const consentFileProvided = Boolean(args.consentFile);
    if (consentFileProvided) {
        consents = loadConsentFile(resolve(args.consentFile));
    }

    // Trigger the same validation runChain uses, without running desks yet.
    // An empty or invalid brief / id list throws RunError before the loop.
    runChain(ids, brief, {
        render() {
            return { handoff: "plan", sections: [{ heading: "Plan", body: "plan" }, { heading: "Context", body: "plan" }, { heading: "Pass forward", body: "plan" }] };
        },
    });

    const steps = plannedSteps(ids, consents);

    if (args.dryRun) {
        log("Dry run: validated the brief and planned steps. No artifacts were written.");
        return finish({
            preset: base.preset,
            status: "not_executed",
            steps,
            artifacts: [],
            error: null,
        });
    }

    const outDir = resolve(args.out);
    const runnable = [];
    let halt = null;

    for (const [index, id] of ids.entries()) {
        const agent = AGENT_BY_ID[id];
        const decision = decideConsent(agent, consents, consentFileProvided);
        steps[index].consent_ref = decision.consent_ref;
        if (decision.action !== "run") {
            steps[index].status = decision.action;
            halt = { status: decision.action, error: decision.error, at: index };
            break;
        }
        runnable.push(id);
    }

    const artifactsOut = runnable.length ? runChain(runnable, brief) : [];
    artifactsOut.forEach((item, index) => {
        const order = String(index + 1).padStart(2, "0");
        steps[index].status = "completed";
        steps[index].requires_consent = Boolean(item.requiresConsent);
        steps[index].output_ref = `steps/${order}-${item.agentId}.md`;
        if (item.requiresConsent && steps[index].consent_ref === undefined) {
            steps[index].consent_ref = consents.get(item.agentId)?.ref ?? null;
        }
    });

    if (artifactsOut.stopped) {
        // A handoff of "stop" ends the chain successfully; later desks stay not_executed.
        log(`The chain stopped after ${artifactsOut.stoppedAt} because that desk's handoff was "stop".`);
    }

    const completedIds = artifactsOut.map((item) => item.agentId);
    const rerun = [
        "node integration/run.mjs",
        preset ? `--preset ${quote(preset.id)}` : `--agents ${quote(ids.join(","))}`,
        `--brief ${quote(args.brief)}`,
        `--out ${quote(args.out)}`,
        args.commit ? `--commit ${quote(args.commit)}` : "",
        args.consentFile ? `--consent-file ${quote(args.consentFile)}` : "",
    ].filter(Boolean).join(" ");

    // Only write a package when at least one desk actually ran. A block on
    // the first desk leaves artifacts empty; buildRepo will not accept 0 ids.
    const packaged = completedIds.length
        ? buildRepo(brief, completedIds, artifactsOut, args.commit, {
            nest: false,
            rerun,
            stoppedAt: artifactsOut.stoppedAt ?? null,
        })
        : [];

    let artifacts;
    try {
        artifacts = packaged.length ? writePackage(outDir, packaged) : [];
    } catch (err) {
        const failed = finish({
            preset: base.preset,
            status: "failed",
            steps: steps.map((step, index) => index < completedIds.length
                ? step
                : { ...step, status: index === completedIds.length && halt ? step.status : "not_executed" }),
            artifacts: [],
            error: { code: "internal", message: `failed to write artifacts: ${err.message}` },
        });
        return failed;
    }

    if (halt) {
        log(halt.error.message);
        return finish({
            preset: base.preset,
            status: halt.status,
            steps,
            artifacts,
            error: halt.error,
        });
    }

    return finish({
        preset: base.preset,
        status: "completed",
        steps,
        artifacts,
        error: null,
    });
}

function errorResult(err, started_at, run_id, preset) {
    const messageText = err?.message ?? String(err);
    let code = err?.code;
    if (!code) {
        if (/unknown agent/.test(messageText)) {
            code = "unknown_agent";
        } else if (/brief must be a non-empty string|cannot read brief/.test(messageText)) {
            code = "invalid_brief";
        } else if (/at most \d+ agents/.test(messageText)) {
            code = "cap_exceeded";
        } else if (/agentIds must/.test(messageText)) {
            code = "invalid_input";
        } else if (err instanceof RunError || err?.name === "RunError") {
            code = "invalid_input";
        } else {
            code = "internal";
        }
    }
    const status = code === "internal" ? "failed" : "not_executed";
    const message = err instanceof RunError || err?.name === "RunError"
        ? err.message
        : (err?.stack ?? err?.message ?? String(err));
    if (status === "failed") {
        log(message);
    } else {
        log(err.message ?? message);
    }
    return {
        schema_version: SCHEMA_VERSION,
        run_id,
        preset: preset ?? null,
        status,
        steps: [],
        artifacts: [],
        started_at,
        finished_at: nowIso(),
        error: { code: status === "failed" ? "internal" : code, message: err.message ?? message },
    };
}

function emit(result) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return EXIT_CODES[result.status] ?? EXIT_CODES.failed;
}

export function run(argv = process.argv.slice(2)) {
    const started_at = nowIso();
    const run_id = randomUUID();
    let result;
    try {
        result = execute(argv);
    } catch (err) {
        let preset = null;
        try {
            const args = parseArgs(argv.filter((flag, i, all) => {
                // Best-effort preset recovery for the error body; parse may itself throw.
                return true;
            }));
            if (args.preset) {
                const found = PRESETS.find((item) => item.id === args.preset.trim().toLowerCase() || item.name.toLowerCase() === args.preset.trim().toLowerCase());
                preset = found?.id ?? null;
            }
        } catch {
            preset = null;
        }
        result = errorResult(err, started_at, run_id, preset);
    }
    return { result, exitCode: emit(result) };
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/run.mjs") || process.argv[1]?.endsWith("run.mjs");
if (isMain) {
    const { exitCode } = run(process.argv.slice(2));
    process.exit(exitCode);
}
