#!/usr/bin/env node
/**
 * Run each workflow preset through runChain with a fixed brief.
 * Asserts result shape, handoff continuity, and deterministic output.
 */
import { PRESETS, AGENT_BY_ID, runChain, RunError, handoffSaysStop, MAX_AGENTS } from "../integration/index.mjs";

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
    if (typeof artifact.requiresConsent !== "boolean") {
        fail(`${label} requiresConsent must be a boolean`);
    } else if (artifact.requiresConsent !== Boolean(AGENT_BY_ID[artifact.agentId]?.requiresConsent)) {
        fail(`${label} requiresConsent is ${artifact.requiresConsent}, expected ${Boolean(AGENT_BY_ID[artifact.agentId]?.requiresConsent)}`);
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


function expectRunError(label, fn, match) {
    try {
        fn();
        fail(`${label} should have thrown`);
    } catch (err) {
        if (!(err instanceof RunError) && err?.name !== "RunError") {
            fail(`${label} threw ${err?.name ?? typeof err} instead of RunError: ${err.message}`);
            return;
        }
        if (err instanceof TypeError) {
            fail(`${label} threw TypeError: ${err.message}`);
            return;
        }
        if (match && !match.test(err.message)) {
            fail(`${label} message ${JSON.stringify(err.message)} did not match ${match}`);
            return;
        }
        ok(`${label} threw RunError`);
    }
}

expectRunError("undefined brief", () => runChain(["perplexity"], undefined), /brief must be a non-empty string/);
expectRunError("empty brief", () => runChain(["perplexity"], "   "), /brief must be a non-empty string/);
expectRunError("numeric brief", () => runChain(["perplexity"], 12), /brief must be a non-empty string/);
expectRunError("undefined ids", () => runChain(undefined, BRIEF), /agentIds must be an array/);
expectRunError("empty ids", () => runChain([], BRIEF), /at least one catalog id/);
expectRunError("unknown id", () => runChain(["perplexity", "not-a-real-agent"], BRIEF), /unknown agent id\(s\): not-a-real-agent/);

const nine = ["perplexity", "napkin", "v0", "cursor", "bolt", "gamma", "claude", "phind", "poe"];
if (nine.length !== MAX_AGENTS + 1) {
    fail(`cap fixture should be ${MAX_AGENTS + 1} ids`);
}
expectRunError("nine agents over cap", () => runChain(nine, BRIEF), /at most 8/);

const eight = nine.slice(0, MAX_AGENTS);
try {
    const capped = runChain(eight, BRIEF);
    if (capped.length !== MAX_AGENTS) {
        fail(`eight-agent run returned ${capped.length} artifacts`);
    } else {
        ok("eight-agent run is at the schema cap");
    }
} catch (err) {
    fail(`eight-agent run threw: ${err.message}`);
}

if (handoffSaysStop("STOP") && handoffSaysStop("stop") && handoffSaysStop("Stop\nmore") && !handoffSaysStop("do not stop the presses")) {
    ok("handoffSaysStop only matches a first line of stop");
} else {
    fail("handoffSaysStop does not use the documented rule");
}

const stopIds = ["perplexity", "napkin", "v0", "cursor"];
try {
    const stopped = runChain(stopIds, BRIEF, {
        render(agent, brief, prior) {
            if (agent.id === "napkin") {
                return {
                    handoff: "STOP",
                    sections: [
                        { heading: "Halt", body: "End the chain." },
                        { heading: "Context", body: "Test." },
                        { heading: "Pass forward", body: "stop" },
                    ],
                };
            }
            const priorLine = prior ? prior.handoff : "none";
            return {
                handoff: `${agent.id} ran after ${priorLine}`,
                sections: [
                    { heading: "Job", body: agent.id },
                    { heading: "Context", body: priorLine },
                    { heading: "Pass forward", body: `${agent.id} ran after ${priorLine}` },
                ],
            };
        },
    });
    if (stopped.length !== 2 || stopped[0].agentId !== "perplexity" || stopped[1].agentId !== "napkin") {
        fail(`stop run should end after napkin, got ${stopped.map((item) => item.agentId).join(", ")}`);
    } else if (!stopped.stopped || stopped.stoppedAt !== "napkin") {
        fail(`stop run missing stopped flags: stopped=${stopped.stopped} stoppedAt=${stopped.stoppedAt}`);
    } else {
        ok("chain stops after a desk whose handoff is stop");
    }
} catch (err) {
    fail(`stop run threw: ${err.message}`);
}

try {
    const withWord = runChain(["perplexity", "napkin"], "Please do not stop the presses.");
    if (withWord.length !== 2) {
        fail(`a brief containing "stop" should not halt the chain, got ${withWord.length} artifacts`);
    } else if (withWord.stopped) {
        fail("a brief containing \"stop\" set artifacts.stopped");
    } else {
        ok('a brief that only mentions "stop" does not halt the chain');
    }
} catch (err) {
    fail(`brief-with-stop run threw: ${err.message}`);
}

const consentIds = ["deepswap", "eleven", "did", "cleanup", "otter", "sadtalker", "kling", "runway"];
for (const id of consentIds) {
    if (!AGENT_BY_ID[id]?.requiresConsent) {
        fail(`${id} should be marked requiresConsent in the catalog`);
    }
}
if (consentIds.every((id) => AGENT_BY_ID[id]?.requiresConsent)) {
    ok("rights-sensitive catalog entries set requiresConsent");
}
try {
    const film = runChain(PRESETS.find((item) => item.id === "film").agents, BRIEF);
    const flagged = film.filter((item) => item.requiresConsent).map((item) => item.agentId);
    const expected = film.map((item) => item.agentId).filter((id) => consentIds.includes(id));
    if (JSON.stringify(flagged) !== JSON.stringify(expected) || flagged.length === 0) {
        fail(`film consent flags were ${JSON.stringify(flagged)}, expected ${JSON.stringify(expected)}`);
    } else {
        ok("requiresConsent is surfaced on film artifacts");
    }
    const site = runChain(PRESETS.find((item) => item.id === "site").agents, BRIEF);
    if (site.some((item) => item.requiresConsent)) {
        fail("ship-a-site should not flag consent");
    } else {
        ok("ship-a-site artifacts do not require consent");
    }
} catch (err) {
    fail(`consent surface threw: ${err.message}`);
}

if (errors.length) {
    console.error(`\n${errors.length} preset smoke check(s) failed.`);
    process.exit(1);
}
console.log("\nPreset smoke checks passed.");
