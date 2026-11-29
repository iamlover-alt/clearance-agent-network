# CI

The checks in this repository confirm the catalog, the six workflow presets, and the packaged run output. They do not call vendor APIs and they do not publish or deploy anything.

## Commands

From the repository root, with Node 24:

```bash
npm test
npm run check:links
```

`npm test` runs, in order:

1. `scripts/check-catalog.mjs` — `catalog/agents.json` must contain 30 unique ids, required fields, and valid lanes. Every preset in `integration/agents.mjs` must reference real catalog ids and stay in sync with `workflows/*.json`.
2. `scripts/smoke-presets.mjs` — each of the six presets (Ship a site, Product film, Meeting to memo, Song drop, Photo finish, Research desk) is run through `runChain` with a fixed brief. The check asserts result shape, handoff continuity, and deterministic output, plus input validation, the 8-agent cap, stop-handoff behavior, and `requiresConsent` flags.
3. `scripts/check-packaging.mjs` — `buildRepo` for each preset must produce a README, a `workflow.json` manifest, and `steps/NN-*.md` files that match the manifest. The folder slug must not have a trailing hyphen. The same input must produce the same files. The check also runs `node integration/run.mjs` and asserts a timestamp-free package with a rerun command.

`npm run check:links` sends HEAD, then GET if needed, to every outbound catalog and documentation URL. HTTP 404 (and other confirmed-dead 4xx) fails the check. 403, 429, and TLS or timeout errors are reported as warnings so a vendor outage does not look like a missing page.

## Workflows

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`:

- **Catalog, presets, packaging** runs `npm test`. It is skipped on the weekly schedule.
- **Catalog link health** runs `npm run check:links` as a separate job, including a weekly Monday 08:00 UTC schedule, so a flaky vendor response does not fail the test job.

The publishable module remains `integration/`. The root `package.json` only defines these checks.
