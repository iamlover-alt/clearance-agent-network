#!/usr/bin/env node
/**
 * Probe outbound catalog and documentation URLs.
 * Fails the process on HTTP 404 (and other confirmed-dead 4xx).
 * Warns on 403, 429, and TLS/timeouts so vendor flakiness can be
 * reviewed without treating it as a dead link.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const USER_AGENT = "ClearanceLinkCheck/1.0 (+https://github.com/iamlover-alt/clearance-agent-network)";
const TIMEOUT_MS = 20_000;
const MAX_REDIRS = 10;

const urlPattern = /https?:\/\/[^\s)\]<>"'`,]+/g;

function cleanUrl(raw) {
    return raw.replace(/[.,;:]+$/, "");
}

// $id values use /blob/main/ so they stay stable. A file added in a PR is
// already in the tree, but github.com/.../blob/main/... 404s until main has
// it. Treat those as present when the path exists in this checkout.
function inTreePath(url) {
    const patterns = [
        /^https:\/\/github\.com\/iamlover-alt\/clearance-agent-network\/(?:blob|tree)\/[^/]+\/(.+)$/,
        /^https:\/\/raw\.githubusercontent\.com\/iamlover-alt\/clearance-agent-network\/[^/]+\/(.+)$/,
    ];
    for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) {
            return match[1];
        }
    }
    return null;
}

function addUrl(map, url, source) {
    if (!map.has(url)) {
        map.set(url, new Set());
    }
    map.get(url).add(source);
}

function collectUrls() {
    const map = new Map();
    const catalog = JSON.parse(readFileSync(join(root, "catalog/agents.json"), "utf8"));
    for (const agent of catalog) {
        if (agent?.url) {
            addUrl(map, agent.url, `catalog:${agent.id}`);
        }
    }
    for (const name of readdirSync(join(root, "workflows"))) {
        if (!name.endsWith(".json")) {
            continue;
        }
        const data = JSON.parse(readFileSync(join(root, "workflows", name), "utf8"));
        for (const agent of data.agents ?? []) {
            if (agent?.url) {
                addUrl(map, agent.url, `workflows/${name}:${agent.id}`);
            }
        }
    }
    const extraFiles = [
        "README.md",
        "docs/CI.md",
        "integration/INTEGRATION.md",
        "integration/schema.json",
        "integration/run-result.schema.json",
        "integration/package.json",
    ];
    for (const rel of extraFiles) {
        let text;
        try {
            text = readFileSync(join(root, rel), "utf8");
        } catch {
            continue;
        }
        for (const match of text.match(urlPattern) ?? []) {
            addUrl(map, cleanUrl(match), rel);
        }
    }
    return map;
}

function classify(result) {
    const code = result.status;
    const error = result.error ?? "";
    if (code === 404 || code === 410 || code === 451) {
        return "dead";
    }
    if (
        code === 403
        || code === 401
        || code === 407
        || code === 429
        || code === 408
        || result.kind === "tls"
        || result.kind === "timeout"
        || /tls|ssl|unexpected eof|certificate/i.test(error)
    ) {
        return "warn";
    }
    if (code === 0 || result.kind === "error") {
        return "warn";
    }
    if (code >= 500) {
        return "warn";
    }
    if (code >= 200 && code < 400) {
        return "ok";
    }
    if (code >= 400 && code < 500) {
        return "dead";
    }
    return "warn";
}

async function probeOnce(url, method) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            method,
            redirect: "follow",
            signal: controller.signal,
            headers: { "user-agent": USER_AGENT, accept: "text/html,application/json,*/*" },
        });
        return {
            method,
            status: response.status,
            finalUrl: response.url,
            redirected: response.redirected,
        };
    } catch (err) {
        const message = err?.message ?? String(err);
        const kind = /abort|timeout/i.test(message)
            ? "timeout"
            : /ssl|tls|certificate|eof/i.test(message)
                ? "tls"
                : "error";
        return { method, status: 0, error: message, kind };
    } finally {
        clearTimeout(timer);
    }
}

async function probe(url) {
    const head = await probeOnce(url, "HEAD");
    const headClass = classify(head);
    if (headClass === "ok") {
        return { ...head, used: "HEAD" };
    }
    const get = await probeOnce(url, "GET");
    return { ...get, used: "GET", head };
}

function annotate(level, message) {
    // GitHub Actions workflow command. Harmless when run locally.
    const escaped = message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    console.log(`::${level}::${escaped}`);
}

const urls = collectUrls();
console.log(`Checking ${urls.size} unique URL(s).\n`);

const dead = [];
const warnings = [];
const healthy = [];

for (const [url, sources] of [...urls.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const result = await probe(url);
    let bucket = classify(result);
    const localPath = inTreePath(url);
    if (bucket === "dead" && localPath && existsSync(join(root, localPath))) {
        bucket = "ok";
        result.note = "present in this checkout; not on the default branch yet";
    }
    const from = [...sources].join(", ");
    const where = result.finalUrl && result.finalUrl !== url ? ` -> ${result.finalUrl}` : "";
    const detail = result.error ? ` ${result.error}` : "";
    const note = result.note ? `  [${result.note}]` : "";
    const line = `${bucket === "ok" ? "ok" : bucket}  ${result.used} ${result.status} ${url}${where}  (${from})${detail}${note}`;
    if (bucket === "ok") {
        healthy.push({ url, result, from });
        console.log(line);
    } else if (bucket === "warn") {
        warnings.push({ url, result, from });
        console.log(line);
        annotate("warning", `Unverified ${result.status || result.kind || "error"} ${url}${where}${detail} (${from})`);
    } else {
        dead.push({ url, result, from });
        console.error(line);
        annotate("error", `Dead link ${result.status} ${url}${where} (${from})`);
    }
}

console.log(`\n${healthy.length} ok, ${warnings.length} warning(s), ${dead.length} dead.`);
if (warnings.length) {
    console.log("Warnings (403/429/TLS/timeouts) do not fail this check:");
    for (const item of warnings) {
        console.log(`  - ${item.url}  ${item.result.status || item.result.kind}`);
    }
}
if (dead.length) {
    console.error("Dead links (check fails):");
    for (const item of dead) {
        console.error(`  - ${item.url}  ${item.result.status}`);
    }
    process.exit(1);
}
console.log("\nLink check passed.");
