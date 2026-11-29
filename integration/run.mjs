#!/usr/bin/env node
/**
 * Non-interactive preset runner. Writes a packaged run folder.
 * It only writes handoffs; it does not call vendors, publish, or deploy.
 *
 *   node integration/run.mjs --preset site --brief brief.txt --out out/site-run
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PRESETS, runChain, buildRepo, RunError } from "./index.mjs";

function help() {
    return `Usage:
  node integration/run.mjs --preset <name> --brief <file> --out <dir>
  node integration/run.mjs --agents id,id --brief <file> --out <dir>

Options:
  --preset   Preset id or name (site, film, notes, song, photo, desk)
  --agents   Comma-separated catalog ids (instead of --preset)
  --brief    Path to a text file with the brief
  --out      Directory to write README.md, workflow.json, and steps/
  --commit   Optional commit label stored in the manifest
  --help     Show this help

The run only writes handoffs. It does not call vendor APIs or act on anyone's behalf.
`;
}

function parseArgs(argv) {
    const args = { preset: null, agents: null, brief: null, out: null, commit: null };
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        const take = () => {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith("--")) {
                throw new RunError(`missing value for ${flag}`);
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
        } else {
            throw new RunError(`unknown argument: ${flag}`);
        }
    }
    return args;
}

function resolvePreset(value) {
    const key = value.trim().toLowerCase();
    const found = PRESETS.find((item) => item.id === key || item.name.toLowerCase() === key);
    if (!found) {
        const known = PRESETS.map((item) => `${item.id} (${item.name})`).join(", ");
        throw new RunError(`unknown preset "${value}". Expected one of: ${known}`);
    }
    return found;
}

function quote(value) {
    if (/^[\w./:@-]+$/.test(value)) {
        return value;
    }
    return JSON.stringify(value);
}

function main(argv) {
    const args = parseArgs(argv);
    if (args.help) {
        process.stdout.write(help());
        return 0;
    }
    if (!args.brief || !args.out) {
        throw new RunError("--brief and --out are required.\n" + help());
    }
    if (!args.preset && !args.agents) {
        throw new RunError("provide --preset or --agents.\n" + help());
    }
    if (args.preset && args.agents) {
        throw new RunError("use --preset or --agents, not both");
    }

    const preset = args.preset ? resolvePreset(args.preset) : null;
    const ids = preset ? preset.agents : args.agents;
    const briefPath = resolve(args.brief);
    const outDir = resolve(args.out);
    let brief;
    try {
        brief = readFileSync(briefPath, "utf8");
    } catch (err) {
        throw new RunError(`cannot read brief file ${briefPath}: ${err.message}`);
    }

    const artifacts = runChain(ids, brief);
    const completed = artifacts.map((item) => item.agentId);
    const rerun = [
        "node integration/run.mjs",
        preset ? `--preset ${quote(preset.id)}` : `--agents ${quote(ids.join(","))}`,
        `--brief ${quote(args.brief)}`,
        `--out ${quote(args.out)}`,
        args.commit ? `--commit ${quote(args.commit)}` : "",
    ].filter(Boolean).join(" ");

    const files = buildRepo(brief, completed, artifacts, args.commit, {
        nest: false,
        rerun,
        stoppedAt: artifacts.stoppedAt ?? null,
    });

    for (const file of files) {
        const path = join(outDir, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.content);
    }

    const consent = completed.filter((id, index) => artifacts[index].requiresConsent);
    process.stdout.write(`Wrote ${files.length} files to ${outDir}\n`);
    process.stdout.write(`Desks: ${completed.join(", ")}${artifacts.stopped ? ` (stopped after ${artifacts.stoppedAt})` : ""}\n`);
    if (consent.length) {
        process.stdout.write(`Requires consent: ${consent.join(", ")}. This run only wrote handoffs.\n`);
    }
    return 0;
}

try {
    process.exit(main(process.argv.slice(2)));
} catch (err) {
    const message = err instanceof RunError || err?.name === "RunError" ? err.message : err.stack ?? err.message;
    process.stderr.write(`${message}\n`);
    process.exit(1);
}
