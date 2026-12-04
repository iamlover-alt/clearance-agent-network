#!/usr/bin/env node
/**
 * Run each workflow preset through runChain with a fixed brief.
 * Asserts result shape, handoff continuity, and deterministic output.
 */
import { PRESETS, runChain } from "../integration/index.mjs";

const BRIEF = "Audit smoke for automated preset runs.";
const errors = [];
const ok = (msg) => console.log(`ok  ${msg}`);
const fail = (msg) => {
    errors.push(msg);
    console.error(`fail  ${msg}`);
};

function assertShape(artifact, index, presetId) {
    const label = `${presetId}[${index}]`;
    for (const field of ["agentId", "title", "summary", "handoff", "sections"]) {
        if (artifact?.[field] === undefined || artifact?.[field] === null || artifact?.[field] === "") {
            fail(`${label} is missing ${field}`);
        }
    }
    if (!Array.isArray(artifact.sections)) {
        fail(`${label} sections must be an array`);
        return;
    }
    if (artifact.sections.length !== 3) {
        fail(`${label} expected 3 sections, got ${artifact.sections.length}`);
    }
    if (artifact.sections[2]?.heading !== "Pass forward") {
        fail(`${label} third section must be "Pass forward", got "${artifact.sections[2]?.heading}"`);
    }
    for (const [s, section] of artifact.sections.entries()) {
        if (typeof section?.heading !== "string" || !section.heading) {
            fail(`${label} section ${s} is missing a heading`);
        }
        if (typeof section?.body !== "string" || !section.body) {
            fail(`${label} section ${s} is missing a body`);
        }
    }
    if (typeof artifact.handoff !== "string" || !artifact.handoff.trim()) {
        fail(`${label} handoff must be a non-empty string`);
    }
}

if (!Array.isArray(PRESETS) || PRESETS.length !== 6) {
    fail(`expected 6 presets, got ${PRESETS?.length}`);
}

for (const preset of PRESETS) {
    let first;
    let second;
    try {
        first = runChain(preset.agents, BRIEF);
        second = runChain(preset.agents, BRIEF);
    } catch (err) {
        fail(`${preset.id} runChain threw: ${err.message}`);
        continue;
    }

    if (!Array.isArray(first)) {
        fail(`${preset.id} runChain must return an array`);
        continue;
    }
    if (first.length !== preset.agents.length) {
        fail(`${preset.id} expected ${preset.agents.length} artifacts, got ${first.length}`);
    } else {
        ok(`${preset.id} returned ${first.length} artifacts`);
    }
    if (JSON.stringify(first) !== JSON.stringify(second)) {
        fail(`${preset.id} is not deterministic for a fixed brief`);
    } else {
        ok(`${preset.id} is deterministic`);
    }

    for (const [index, artifact] of first.entries()) {
        if (artifact.agentId !== preset.agents[index]) {
            fail(`${preset.id}[${index}] agentId is "${artifact.agentId}", expected "${preset.agents[index]}"`);
        }
        assertShape(artifact, index, preset.id);
        if (index > 0) {
            const prior = first[index - 1];
            const forwarded = artifact.sections.some((section) =>
                typeof section.body === "string" && section.body.includes(prior.handoff)
            );
            if (!forwarded) {
                fail(`${preset.id}[${index}] (${artifact.agentId}) does not include upstream handoff from ${prior.agentId}`);
            }
        }
    }
    const continuityOk = first.length === preset.agents.length
        && first.every((artifact, index) => {
            if (index === 0) {
                return true;
            }
            return artifact.sections.some((section) => section.body.includes(first[index - 1].handoff));
        });
    if (continuityOk && first.length === preset.agents.length) {
        ok(`${preset.id} handoff continuity holds`);
    }
}

if (errors.length) {
    console.error(`\n${errors.length} preset smoke check(s) failed.`);
    process.exit(1);
}
console.log("\nPreset smoke checks passed.");
