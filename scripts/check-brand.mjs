#!/usr/bin/env node
/**
 * Confirm the brand assets exist, stay on the four-color palette,
 * and use the Open Graph size. No network.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const brandDir = join(root, "brand");
const errors = [];
const ok = (msg) => console.log(`ok  ${msg}`);
const fail = (msg) => {
    errors.push(msg);
    console.error(`fail  ${msg}`);
};

const PALETTE = new Set(["0c0d0b", "f3eee4", "c6f54e", "9a9386"]);
const REQUIRED = ["og.svg", "mark.svg"];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function normalizeHex(raw) {
    const hex = raw.toLowerCase();
    if (hex.length === 3 || hex.length === 4) {
        const rgb = hex
            .slice(0, 3)
            .split("")
            .map((ch) => ch + ch)
            .join("");
        return { rgb, alpha: hex.length === 4 };
    }
    if (hex.length === 6) {
        return { rgb: hex, alpha: false };
    }
    if (hex.length === 8) {
        return { rgb: hex.slice(0, 6), alpha: true };
    }
    return null;
}

function paletteHex(value) {
    const match = value.trim().match(/^#([0-9a-fA-F]{3,8})$/);
    if (!match) {
        return false;
    }
    const normalized = normalizeHex(match[1]);
    return Boolean(normalized && !normalized.alpha && PALETTE.has(normalized.rgb));
}

function allowedColor(value) {
    const color = value.trim().toLowerCase();
    return color === "none" || color === "transparent" || paletteHex(value);
}

function rootSvgTag(svg) {
    const match = svg.match(/<svg\b[^>]*>/i);
    return match ? match[0] : null;
}

function viewBoxSize(tag) {
    const match = tag.match(/\bviewBox\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const value = match?.[1] ?? match?.[2];
    if (!value) {
        return null;
    }
    const parts = value
        .trim()
        .split(/[\s,]+/)
        .map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
        return null;
    }
    return { width: parts[2], height: parts[3] };
}

function pngIhdr(buf) {
    if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
        return null;
    }
    if (buf.subarray(12, 16).toString("ascii") !== "IHDR") {
        return null;
    }
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

if (!existsSync(brandDir)) {
    fail("brand/ directory is missing");
} else {
    for (const name of REQUIRED) {
        const path = join(brandDir, name);
        if (!existsSync(path)) {
            fail(`brand/${name} is missing`);
        } else if (readFileSync(path).length === 0) {
            fail(`brand/${name} is empty`);
        } else {
            ok(`brand/${name} exists`);
        }
    }

    const svgNames = readdirSync(brandDir)
        .filter((name) => name.endsWith(".svg"))
        .sort();
    if (svgNames.length === 0) {
        fail("brand/ has no SVG files");
    }

    for (const name of svgNames) {
        const text = readFileSync(join(brandDir, name), "utf8");
        const badHex = new Set();
        for (const match of text.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) {
            const normalized = normalizeHex(match[1]);
            if (!normalized || normalized.alpha || !PALETTE.has(normalized.rgb)) {
                badHex.add(`#${match[1]}`);
            }
        }
        for (const hex of badHex) {
            fail(`brand/${name} uses a color outside the palette: ${hex}`);
        }

        const badAttrs = new Set();
        const noteColor = (value) => {
            const color = value.trim();
            // Hex values are reported by the scan above.
            if (/^#(?:[0-9a-fA-F]{3,8})$/.test(color)) {
                return;
            }
            if (!allowedColor(color)) {
                badAttrs.add(color);
            }
        };
        const attrPattern = /\b(?:fill|stroke|stop-color|flood-color|color)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
        for (const match of text.matchAll(attrPattern)) {
            noteColor(match[1] ?? match[2] ?? "");
        }
        const stylePattern = /\b(?:fill|stroke|stop-color|flood-color|color)\s*:\s*([^;"']+)/gi;
        for (const match of text.matchAll(stylePattern)) {
            noteColor(match[1] ?? "");
        }
        for (const value of badAttrs) {
            fail(`brand/${name} uses a disallowed color value: ${value}`);
        }

        if (badHex.size === 0 && badAttrs.size === 0) {
            ok(`brand/${name} uses only the palette`);
        }
    }

    const ogPath = join(brandDir, "og.svg");
    if (existsSync(ogPath)) {
        const og = readFileSync(ogPath, "utf8");
        const tag = rootSvgTag(og);
        const box = tag ? viewBoxSize(tag) : null;
        if (!box) {
            fail("brand/og.svg is missing a root viewBox");
        } else if (box.width !== 1200 || box.height !== 630) {
            fail(`brand/og.svg viewBox is ${box.width}x${box.height}, expected 1200x630`);
        } else {
            ok("brand/og.svg viewBox is 1200x630");
        }
    }
}

const pngPath = join(brandDir, "og.png");
if (!existsSync(pngPath)) {
    ok("brand/og.png is not present; IHDR check skipped");
} else {
    const size = pngIhdr(readFileSync(pngPath));
    if (!size) {
        fail("brand/og.png is not a PNG with an IHDR chunk");
    } else if (size.width !== 1200 || size.height !== 630) {
        fail(`brand/og.png IHDR is ${size.width}x${size.height}, expected 1200x630`);
    } else {
        ok("brand/og.png IHDR is 1200x630");
    }
}

if (errors.length) {
    console.error(`\n${errors.length} brand check(s) failed.`);
    process.exit(1);
}
console.log("\nBrand check passed.");
