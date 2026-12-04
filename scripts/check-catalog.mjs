#!/usr/bin/env node
/**
 * Validate the agent catalog and confirm every workflow preset
 * references real catalog ids.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS, AGENT_BY_ID, PRESETS, catalogFile } from "../integration/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const ok = (msg) => console.log(`ok  ${msg}`);
const fail = (msg) => {
    errors.push(msg);
    console.error(`fail  ${msg}`);
};

const REQUIRED = ["n", "id", "name", "host", "url", "lane", "delivers", "blurb"];
const ALLOWED_LANES = new Set([
    "picture",
    "motion",
    "voice",
    "sound",
    "code",
    "search",
    "words",
]);
const EXPECTED_COUNT = 30;

function loadJson(rel) {
    const path = join(root, rel);
    try {
        return { path, data: JSON.parse(readFileSync(path, "utf8")) };
    } catch (err) {
        fail(`cannot parse ${rel}: ${err.message}`);
        return { path, data: null };
    }
}

const catalog = loadJson("catalog/agents.json");
if (!Array.isArray(catalog.data)) {
    fail("catalog/agents.json must be an array");
} else {
    const agents = catalog.data;
    if (agents.length !== EXPECTED_COUNT) {
        fail(`catalog has ${agents.length} entries, expected ${EXPECTED_COUNT}`);
    } else {
        ok(`catalog has ${EXPECTED_COUNT} entries`);
    }

    const ids = agents.map((agent) => agent?.id);
    const unique = new Set(ids);
    if (unique.size !== ids.length) {
        const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
        fail(`duplicate catalog ids: ${[...new Set(dupes)].join(", ")}`);
    } else if (ids.length === EXPECTED_COUNT) {
        ok("catalog ids are unique");
    }

    const numbers = agents.map((agent) => agent?.n);
    const expectedN = Array.from({ length: agents.length }, (_, i) => i + 1);
    if (JSON.stringify(numbers) !== JSON.stringify(expectedN)) {
        fail(`catalog n values must be 1..${agents.length} in order, got ${JSON.stringify(numbers)}`);
    } else {
        ok("catalog n values are 1..n in order");
    }

    for (const [index, agent] of agents.entries()) {
        const label = agent?.id ?? `#${index + 1}`;
        if (agent === null || typeof agent !== "object" || Array.isArray(agent)) {
            fail(`catalog entry ${label} is not an object`);
            continue;
        }
        for (const field of REQUIRED) {
            const value = agent[field];
            if (value === undefined || value === null || value === "") {
                fail(`${label} is missing required field "${field}"`);
            } else if (typeof value !== "number" && typeof value !== "string") {
                fail(`${label}.${field} must be a string or number`);
            }
        }
        if (agent.id !== undefined && !/^[a-z][a-z0-9]*$/.test(String(agent.id))) {
            fail(`${label} id must be a lowercase alphanumeric slug`);
        }
        if (agent.lane && !ALLOWED_LANES.has(agent.lane)) {
            fail(`${label} has unknown lane "${agent.lane}"`);
        }
        if (typeof agent.url === "string" && !/^https:\/\//.test(agent.url)) {
            fail(`${label} url must be an https URL`);
        }
    }
    if (errors.length === 0) {
        ok("required fields, lanes, and https urls look valid");
    }
}

if (AGENTS.length !== EXPECTED_COUNT) {
    fail(`integration AGENTS has ${AGENTS.length} entries, expected ${EXPECTED_COUNT}`);
} else {
    ok("integration AGENTS has 30 entries");
}

const generated = JSON.parse(catalogFile().content);
if (JSON.stringify(generated) !== JSON.stringify(catalog.data)) {
    fail("catalog/agents.json does not match catalogFile() from integration/agents.mjs");
} else {
    ok("catalog/agents.json matches integration AGENTS");
}

if (!Array.isArray(PRESETS) || PRESETS.length !== 6) {
    fail(`expected 6 presets, got ${PRESETS?.length}`);
} else {
    ok("six workflow presets are defined");
}

const expectedPresets = [
    { id: "site", name: "Ship a site" },
    { id: "film", name: "Product film" },
    { id: "notes", name: "Meeting to memo" },
    { id: "song", name: "Song drop" },
    { id: "photo", name: "Photo finish" },
    { id: "desk", name: "Research desk" },
];

for (const expected of expectedPresets) {
    const preset = PRESETS.find((item) => item.id === expected.id);
    if (!preset) {
        fail(`missing preset "${expected.id}"`);
        continue;
    }
    if (preset.name !== expected.name) {
        fail(`preset ${expected.id} name is "${preset.name}", expected "${expected.name}"`);
    }
    if (!Array.isArray(preset.agents) || preset.agents.length === 0) {
        fail(`preset ${expected.id} has no agents`);
        continue;
    }
    const unknown = preset.agents.filter((id) => !AGENT_BY_ID[id]);
    if (unknown.length) {
        fail(`preset ${expected.id} references unknown ids: ${unknown.join(", ")}`);
    } else {
        ok(`preset ${expected.id} (${preset.name}) references ${preset.agents.length} catalog ids`);
    }

    const workflow = loadJson(`workflows/${expected.id}.json`);
    if (!workflow.data) {
        continue;
    }
    const workflowIds = (workflow.data.agents ?? []).map((agent) => agent.id ?? agent);
    if (JSON.stringify(workflowIds) !== JSON.stringify(preset.agents)) {
        fail(`workflows/${expected.id}.json agents do not match PRESETS`);
    }
    if (workflow.data.name !== preset.name) {
        fail(`workflows/${expected.id}.json name does not match PRESETS`);
    }
    if (workflow.data.line !== preset.line) {
        fail(`workflows/${expected.id}.json line does not match PRESETS`);
    }
}

const schema = loadJson("integration/schema.json");
if (schema.data) {
    if (schema.data.title !== "ClearanceRun") {
        fail("integration/schema.json title should be ClearanceRun");
    }
    const agentIds = schema.data.properties?.agentIds;
    if (agentIds?.maxItems !== 8 || agentIds?.minItems !== 1) {
        fail("integration/schema.json agentIds must be minItems 1, maxItems 8");
    }
    const required = schema.data.required ?? [];
    if (!required.includes("brief") || !required.includes("agentIds")) {
        fail("integration/schema.json must require brief and agentIds");
    } else {
        ok("integration/schema.json request shape is present");
    }
}

if (errors.length) {
    console.error(`\n${errors.length} catalog check(s) failed.`);
    process.exit(1);
}
console.log("\nCatalog check passed.");
