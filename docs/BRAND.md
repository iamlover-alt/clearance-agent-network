# Brand

Clearance uses a dark editorial palette and a geometric scales mark. The mark is drawn from lines, a circle, and triangles. These files are repository assets. They do not imply a partnership with anyone.

## Palette

Use these hex values only.

| Name | Hex | Use |
| --- | --- | --- |
| Ink | `#0c0d0b` | Background |
| Bone | `#f3eee4` | Primary text and strokes |
| Signal lime | `#c6f54e` | The single accent |
| Muted | `#9a9386` | Secondary text |

## Usage

- Put compositions on an ink background.
- Use bone for the wordmark and for the mark's strokes.
- Use signal lime once per composition. On the scales mark, that accent is the beam.
- Use muted for secondary lines, such as the Open Graph subline.
- Do not introduce colors outside this palette. `none` and `transparent` are the only non-palette paint values.
- Do not add third-party logos, vendor wordmarks, or any mark that implies a partnership or endorsement.
- Do not embed or download third-party fonts. Text uses a generic stack: Georgia, Times New Roman, Times, serif.

## Assets

| File | Size | Role |
| --- | --- | --- |
| `brand/mark.svg` | 512×512 | Standalone scales mark for a favicon or avatar |
| `brand/og.svg` | 1200×630 | Open Graph source artwork |
| `brand/og.png` | 1200×630 | PNG rendered from `brand/og.svg` |

`scripts/check-brand.mjs` checks that the SVG files exist, that `brand/og.svg` has a 1200×630 viewBox, that every hex color in `brand/*.svg` is one of the four palette values, and that `brand/og.png`, when present, has a 1200×630 IHDR. It runs as part of `npm test` and does not use the network.

## GitHub social preview

Setting the repository social preview is a GitHub repository setting. The owner uploads `brand/og.png` by hand in the repository settings. The checks in this repository do not change that setting, and this change does not attempt the upload.
