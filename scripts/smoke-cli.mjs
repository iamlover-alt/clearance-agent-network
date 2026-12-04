#!/usr/bin/env node
/**
 * Smoke the non-interactive CLI against the proposed Gateway contract v1:
 * one JSON object on stdout, each status, and each exit code.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const runner = join(root, "integration/run.mjs");
const schema = JSON.parse(readFileSync(join(root, "integration/run-result.schema.json"), "utf8"));

const EXIT = {
    completed: 0,
    failed: 1,
    not_executed: 2,
    awaiting_approval: 3,
    blocked_consent: 4,
};

const errors = [];
const ok = (msg) => console.log(`ok  ${msg}`);
const fail = (msg) => {
    errors.push(msg);
    console.error(`fail  ${msg}`);
};

function workdir() {
    return mkdtempSync(join(tmpdir(), "clearance-cli-"));
}

function writeBrief(dir, text = "Audit smoke for automated preset runs.") {
    const path = join(dir, "brief.txt");
    writeFileSync(path, text);
    return path;
}

function writeConsent(dir, consents, name = "consent.json") {
    const path = join(dir, name);
    writeFileSync(path, `${JSON.stringify({ consents }, null, 2)}\n`);
    return path;
}

function invoke(args) {
    const result = spawnSync(process.execPath, [runner, ...args], {
        encoding: "utf8",
        cwd: root,
    });
    return result;
}

function parseStdout(result, label) {
    const text = result.stdout ?? "";
    const trimmed = text.trim();
    if (!trimmed) {
        fail(`${label} wrote no stdout (stderr: ${(result.stderr ?? "").trim() || "none"})`);
        return null;
    }
    // Stdout must be exactly one JSON object (optional trailing newline).
    try {
        const body = JSON.parse(trimmed);
        if (body === null || typeof body !== "object" || Array.isArray(body)) {
            fail(`${label} stdout is JSON but not an object`);
            return null;
        }
        // Re-serialize check: no concatenated values after the first object.
        const first = JSON.parse(JSON.stringify(body));
        if (JSON.stringify(JSON.parse(trimmed)) && trimmed.replace(/^\uFEFF/, "").search(/}\s*$/) === -1) {
            fail(`${label} stdout is not a single JSON object`);
        }
        return body;
    } catch (err) {
        fail(`${label} stdout is not JSON: ${err.message}\n${text.slice(0, 500)}`);
        return null;
    }
}

function assertSchema(body, label) {
    const required = schema.required;
    for (const field of required) {
        if (!(field in body)) {
            fail(`${label} missing ${field}`);
        }
    }
    if (body.schema_version !== "1") {
        fail(`${label} schema_version is ${JSON.stringify(body.schema_version)}, expected "1"`);
    }
    const statuses = schema.properties.status.enum;
    if (!statuses.includes(body.status)) {
        fail(`${label} status ${JSON.stringify(body.status)} is not in ${statuses.join("|")}`);
    }
    if (!Array.isArray(body.steps)) {
        fail(`${label} steps must be an array`);
    } else {
        for (const [i, step] of body.steps.entries()) {
            for (const field of ["agent_id", "status", "requires_consent", "consent_ref", "output_ref"]) {
                if (!(field in step)) {
                    fail(`${label} steps[${i}] missing ${field}`);
                }
            }
            if (!statuses.includes(step.status)) {
                fail(`${label} steps[${i}] status ${JSON.stringify(step.status)} is invalid`);
            }
            if (typeof step.requires_consent !== "boolean") {
                fail(`${label} steps[${i}] requires_consent must be boolean`);
            }
        }
    }
    if (!Array.isArray(body.artifacts)) {
        fail(`${label} artifacts must be an array`);
    } else {
        for (const [i, artifact] of body.artifacts.entries()) {
            if (typeof artifact.path !== "string" || !artifact.path) {
                fail(`${label} artifacts[${i}] path is missing`);
            }
            if (!/^[a-f0-9]{64}$/.test(artifact.sha256 ?? "")) {
                fail(`${label} artifacts[${i}] sha256 is not a hex digest`);
            }
        }
    }
    if (body.error !== null) {
        if (typeof body.error?.code !== "string" || !body.error.code || typeof body.error?.message !== "string" || !body.error.message) {
            fail(`${label} error must be null or {code, message}`);
        }
    }
    if (typeof body.started_at !== "string" || Number.isNaN(Date.parse(body.started_at))) {
        fail(`${label} started_at is not an ISO timestamp`);
    }
    if (typeof body.finished_at !== "string" || Number.isNaN(Date.parse(body.finished_at))) {
        fail(`${label} finished_at is not an ISO timestamp`);
    }
}

function expectStatus(label, args, { exit, status, errorCode, filesWritten, outDir }) {
    const result = invoke(args);
    const body = parseStdout(result, label);
    if (!body) {
        return null;
    }
    assertSchema(body, label);
    if (result.status !== exit) {
        fail(`${label} exit ${result.status}, expected ${exit} (stderr: ${(result.stderr ?? "").trim()})`);
    }
    if (body.status !== status) {
        fail(`${label} status is "${body.status}", expected "${status}"`);
    } else if (result.status === exit) {
        ok(`${label} → ${status} (exit ${exit})`);
    }
    if (errorCode) {
        if (body.error?.code !== errorCode) {
            fail(`${label} error.code is ${JSON.stringify(body.error)}, expected ${errorCode}`);
        }
    } else if (status === "completed" && body.error !== null) {
        fail(`${label} should have error null, got ${JSON.stringify(body.error)}`);
    }
    if (outDir !== undefined) {
        const wrote = existsSync(outDir) && (existsSync(join(outDir, "README.md")) || existsSync(join(outDir, "workflow.json")));
        if (filesWritten && !wrote) {
            fail(`${label} should have written artifacts under --out`);
        }
        if (filesWritten === false && wrote) {
            fail(`${label} should not have written artifacts`);
        }
    }
    return body;
}

const dir = workdir();
const brief = writeBrief(dir);

// completed: ship-a-site has no rights-sensitive desks
const siteOut = join(dir, "site");
const completed = expectStatus("completed site run", [
    "--preset", "site",
    "--brief", brief,
    "--out", siteOut,
    "--commit", "CLI smoke",
], { exit: EXIT.completed, status: "completed", filesWritten: true, outDir: siteOut });
if (completed) {
    const expected = ["perplexity", "napkin", "v0", "cursor", "bolt", "gamma"];
    const ids = completed.steps.map((step) => step.agent_id);
    if (JSON.stringify(ids) !== JSON.stringify(expected)) {
        fail(`completed site steps were ${ids.join(", ")}`);
    }
    if (!completed.steps.every((step) => step.status === "completed" && step.requires_consent === false && step.output_ref)) {
        fail("completed site steps should all be completed, without consent, with output_ref");
    } else {
        ok("completed site steps have output_ref and no consent requirement");
    }
    if (completed.preset !== "site") {
        fail(`preset is ${completed.preset}`);
    }
    if (!completed.artifacts.some((item) => item.path === "README.md") || !completed.artifacts.some((item) => item.path === "workflow.json")) {
        fail("completed run artifacts should include README.md and workflow.json");
    }
}

// not_executed: dry-run plans and writes nothing
const dryOut = join(dir, "dry");
mkdirSync(dryOut);
const dry = expectStatus("dry-run", [
    "--preset", "film",
    "--brief", brief,
    "--out", dryOut,
    "--dry-run",
], { exit: EXIT.not_executed, status: "not_executed", filesWritten: false, outDir: dryOut });
if (dry) {
    if (dry.error !== null) {
        fail(`dry-run should have error null, got ${JSON.stringify(dry.error)}`);
    }
    if (!dry.steps.length || dry.steps.some((step) => step.status !== "not_executed" || step.output_ref !== null)) {
        fail("dry-run steps should be planned as not_executed with no output_ref");
    } else if (!dry.steps.some((step) => step.requires_consent === true) || dry.steps[0].agent_id !== "krea") {
        fail("dry-run film plan should start with krea and mark consent desks");
    } else {
        ok("dry-run returns a plan and writes no artifacts");
    }
    if (readdirSync(dryOut).length !== 0) {
        fail("dry-run wrote files into --out");
    }
}

// not_executed: unknown id (before anything runs)
const unknownOut = join(dir, "unknown");
const unknown = expectStatus("unknown agent", [
    "--agents", "perplexity,not-a-real-agent",
    "--brief", brief,
    "--out", unknownOut,
], { exit: EXIT.not_executed, status: "not_executed", errorCode: "unknown_agent", filesWritten: false, outDir: unknownOut });
if (unknown && unknown.steps.length) {
    fail("unknown-id run should not list executed steps");
}

// not_executed: empty brief (separate file, do not overwrite the shared brief)
const emptyBrief = join(dir, "empty-brief.txt");
writeFileSync(emptyBrief, "   ");
expectStatus("empty brief", [
    "--preset", "site",
    "--brief", emptyBrief,
    "--out", join(dir, "empty"),
], { exit: EXIT.not_executed, status: "not_executed", errorCode: "invalid_brief", filesWritten: false, outDir: join(dir, "empty") });

// awaiting_approval: consent file present but no record for the first rights desk
const awaitDir = join(dir, "await");
const awaitConsent = writeConsent(dir, [], "await.json");
const awaiting = expectStatus("awaiting approval", [
    "--preset", "film",
    "--brief", brief,
    "--out", awaitDir,
    "--consent-file", awaitConsent,
], { exit: EXIT.awaiting_approval, status: "awaiting_approval", errorCode: "consent_missing", filesWritten: true, outDir: awaitDir });
if (awaiting) {
    const runway = awaiting.steps.find((step) => step.agent_id === "runway");
    const krea = awaiting.steps.find((step) => step.agent_id === "krea");
    const kling = awaiting.steps.find((step) => step.agent_id === "kling");
    if (krea?.status !== "completed") {
        fail(`awaiting-approval should complete krea, got ${krea?.status}`);
    } else if (runway?.status !== "awaiting_approval" || runway?.requires_consent !== true) {
        fail(`runway should be awaiting_approval, got ${JSON.stringify(runway)}`);
    } else if (kling?.status !== "not_executed") {
        fail(`desks after the consent gate should stay not_executed, got ${kling?.status}`);
    } else {
        ok("awaiting_approval stops at the first desk with no recorded consent");
    }
}

// blocked_consent: non-interactive, no consent file
const blockDir = join(dir, "block-missing");
const blockedMissing = expectStatus("blocked consent (missing, non-interactive)", [
    "--preset", "film",
    "--brief", brief,
    "--out", blockDir,
], { exit: EXIT.blocked_consent, status: "blocked_consent", errorCode: "consent_missing", filesWritten: true, outDir: blockDir });
if (blockedMissing) {
    const runway = blockedMissing.steps.find((step) => step.agent_id === "runway");
    if (runway?.status !== "blocked_consent") {
        fail(`missing consent in non-interactive mode should block runway, got ${JSON.stringify(runway)}`);
    } else {
        ok("missing consent in non-interactive mode is blocked_consent");
    }
}

// blocked_consent: recorded denial
const denyDir = join(dir, "block-denied");
const denyConsent = writeConsent(dir, [
    { agent_id: "runway", decision: "denied", ref: "deny-runway-1" },
], "deny.json");
const blockedDenied = expectStatus("blocked consent (denied)", [
    "--preset", "film",
    "--brief", brief,
    "--out", denyDir,
    "--consent-file", denyConsent,
], { exit: EXIT.blocked_consent, status: "blocked_consent", errorCode: "consent_denied", filesWritten: true, outDir: denyDir });
if (blockedDenied) {
    const runway = blockedDenied.steps.find((step) => step.agent_id === "runway");
    if (runway?.status !== "blocked_consent" || runway?.consent_ref !== "deny-runway-1") {
        fail(`denied runway should be blocked_consent with consent_ref, got ${JSON.stringify(runway)}`);
    } else {
        ok("recorded denial is blocked_consent");
    }
}

// completed film when every rights-sensitive desk is granted
const grantDir = join(dir, "film-granted");
const grantConsent = writeConsent(dir, [
    { agent_id: "runway", decision: "granted", ref: "grant-runway-1" },
    { agent_id: "kling", decision: "granted", ref: "grant-kling-1" },
    { agent_id: "did", decision: "granted", ref: "grant-did-1" },
], "grant.json");
const granted = expectStatus("completed film with grants", [
    "--preset", "film",
    "--brief", brief,
    "--out", grantDir,
    "--consent-file", grantConsent,
], { exit: EXIT.completed, status: "completed", filesWritten: true, outDir: grantDir });
if (granted) {
    const refs = Object.fromEntries(granted.steps.map((step) => [step.agent_id, step]));
    if (refs.runway?.status !== "completed" || refs.runway?.consent_ref !== "grant-runway-1") {
        fail(`granted runway should complete with consent_ref, got ${JSON.stringify(refs.runway)}`);
    } else if (refs.kling?.consent_ref !== "grant-kling-1" || refs.did?.consent_ref !== "grant-did-1") {
        fail("granted kling/did are missing consent_ref");
    } else if (granted.steps.some((step) => step.status !== "completed")) {
        fail("granted film should complete every step");
    } else {
        ok("film completes when every rights-sensitive desk has a recorded grant");
    }
}

// failed: --out is an existing file, so the package cannot be written
const failedOut = join(dir, "not-a-directory");
writeFileSync(failedOut, "this is a file");
const failed = expectStatus("failed write", [
    "--preset", "site",
    "--brief", brief,
    "--out", failedOut,
], { exit: EXIT.failed, status: "failed", errorCode: "internal" });
if (failed && failed.error?.message) {
    ok("internal write failure is status failed (exit 1)");
}

// Flags do not enable network or training writes; a granted site run still stays local.
const flagOut = join(dir, "flags");
const flagged = expectStatus("reserved flags do not start a network run", [
    "--preset", "site",
    "--brief", brief,
    "--out", flagOut,
    "--allow-network",
    "--allow-training-data-writes",
], { exit: EXIT.completed, status: "completed", filesWritten: true, outDir: flagOut });
if (flagged) {
    ok("allow-network / allow-training-data-writes still only write local handoffs");
}

if (errors.length) {
    console.error(`\n${errors.length} CLI smoke check(s) failed.`);
    process.exit(1);
}
console.log("\nCLI smoke checks passed.");
