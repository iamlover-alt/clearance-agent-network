#!/usr/bin/env node
/**
 * Run buildRepo for each preset and assert the packaged run shape.
 */
import { PRESETS, buildRepo, runChain } from "../integration/index.mjs";

const BRIEF = "Audit smoke for automated preset runs.";
const MESSAGE = "CI packaging check";
const errors = [];
const ok = (msg) => console.log(`ok  ${msg}`);
const fail = (msg) => {
    errors.push(msg);
    console.error(`fail  ${msg}`);
};

function byPath(files) {
    return new Map(files.map((file) => [file.path, file.content]));
}

for (const preset of PRESETS) {
    let files;
    let again;
    let artifacts;
    try {
        artifacts = runChain(preset.agents, BRIEF);
        files = buildRepo(BRIEF, preset.agents, artifacts, MESSAGE);
        again = buildRepo(BRIEF, preset.agents, artifacts, MESSAGE);
    } catch (err) {
        fail(`${preset.id} buildRepo threw: ${err.message}`);
        continue;
    }

    if (!Array.isArray(files) || files.length === 0) {
        fail(`${preset.id} buildRepo returned no files`);
        continue;
    }
    if (JSON.stringify(files) !== JSON.stringify(again)) {
        fail(`${preset.id} buildRepo is not reproducible for the same input`);
    } else {
        ok(`${preset.id} buildRepo is reproducible`);
    }

    const roots = new Set(files.map((file) => file.path.split("/")[0]));
    if (roots.size !== 1) {
        fail(`${preset.id} packaged files span multiple roots: ${[...roots].join(", ")}`);
    }
    const slug = [...roots][0];
    if (!slug) {
        fail(`${preset.id} produced an empty slug`);
    } else if (slug.endsWith("-") || slug.startsWith("-")) {
        fail(`${preset.id} slug has a leading or trailing hyphen: "${slug}"`);
    } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        fail(`${preset.id} slug is not a stable kebab-case folder: "${slug}"`);
    } else {
        ok(`${preset.id} slug is "${slug}"`);
    }

    const paths = new Set(files.map((file) => file.path));
    const readmePath = `${slug}/README.md`;
    const manifestPath = `${slug}/workflow.json`;
    if (!paths.has(readmePath)) {
        fail(`${preset.id} is missing ${readmePath}`);
    } else if (!String(byPath(files).get(readmePath) ?? "").trim()) {
        fail(`${preset.id} README.md is empty`);
    } else {
        ok(`${preset.id} has README.md`);
    }

    if (!paths.has(manifestPath)) {
        fail(`${preset.id} is missing ${manifestPath}`);
        continue;
    }

    let manifest;
    try {
        manifest = JSON.parse(byPath(files).get(manifestPath));
    } catch (err) {
        fail(`${preset.id} workflow.json is not valid JSON: ${err.message}`);
        continue;
    }

    if (manifest.brief !== BRIEF) {
        fail(`${preset.id} manifest brief does not match the input`);
    }
    if (manifest.commit !== MESSAGE) {
        fail(`${preset.id} manifest commit does not match the input`);
    }
    if (manifest.name !== slug) {
        fail(`${preset.id} manifest name "${manifest.name}" does not match slug "${slug}"`);
    }
    const manifestIds = (manifest.agents ?? []).map((agent) => agent.id ?? agent);
    if (JSON.stringify(manifestIds) !== JSON.stringify(preset.agents)) {
        fail(`${preset.id} manifest agents do not match the preset: ${JSON.stringify(manifestIds)}`);
    }

    const stepFiles = files
        .filter((file) => file.path.startsWith(`${slug}/steps/`) && file.path.endsWith(".md"))
        .sort((a, b) => a.path.localeCompare(b.path));

    if (stepFiles.length !== preset.agents.length) {
        fail(`${preset.id} expected ${preset.agents.length} step files, got ${stepFiles.length}`);
    }

    for (const [index, id] of preset.agents.entries()) {
        const order = String(index + 1).padStart(2, "0");
        const expected = `${slug}/steps/${order}-${id}.md`;
        if (!paths.has(expected)) {
            fail(`${preset.id} is missing ${expected}`);
        } else if (!String(byPath(files).get(expected) ?? "").trim()) {
            fail(`${preset.id} ${expected} is empty`);
        }
        const declared = manifest.agents?.[index];
        if (declared && declared.id !== id) {
            fail(`${preset.id} manifest step ${order} is ${declared.id}, expected ${id}`);
        }
    }

    if (stepFiles.length === preset.agents.length && paths.has(readmePath) && paths.has(manifestPath)) {
        ok(`${preset.id} README, workflow.json, and steps match the manifest`);
    }
}

if (errors.length) {
    console.error(`\n${errors.length} packaging check(s) failed.`);
    process.exit(1);
}
console.log("\nPackaging checks passed.");
