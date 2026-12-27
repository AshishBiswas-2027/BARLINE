# Barline: reinforcement BOQ review

**Live site (invented examples only): https://barline.ashishjsr2003.workers.dev**

Barline helps a senior estimator check a prepared reinforcement estimate: kg of steel by bar diameter for isolated footings, ground-floor columns and the beams of the slab over the ground floor. It shows how much steel there is, what is most likely wrong, what the drawing says, what a correction changes and what is left.

![Overview](docs/screenshots/02-overview.png)

## Try it in three minutes
1. Open the live site and press **Try an example**. All examples are invented.
2. Press **Review & answer**. The question stands beside the marked place on the drawing.
3. Enter a value and press **Preview change**: you see the change in kg, the members and the approvals affected.
4. Save it with a reason.
5. Open **Activity history** to compare or undo.
6. Press **Download Excel**: a BOQ with live formulas, drawing references, assumptions and missing quantities.

## Open a real review
The real estimate is **not in this repository**. It is delivered separately as a review file (`Barline-Review-r0b.html`) and a workbook (`Barline-BOQ-r0b.xlsx`).

Double-click the review file (Edge or Chrome) and choose your two original drawing PDFs, structural and architectural. If a double-click does not work, open the live site, press **Open review files** and choose the same three files. No separate JSON file is needed. The files are read in your browser and are not uploaded. A drawing must be the exact file the values were read from.

## Four estimator workflows
| Workflow | What you do |
|---|---|
| Check the quantities | BOQ by member and diameter, with the formula behind each line |
| Find what is doubtful | Risk queue and engineering checks, with the reason for each item |
| Verify on the drawing | Evidence review: the question beside the marked note |
| Correct and hand over | Preview, save with a reason, history and undo, approval, Excel |

| Evidence review | Correction preview |
|---|---|
| ![Evidence review](docs/screenshots/03-evidence-review.png) | ![Correction preview](docs/screenshots/06-correction-preview.png) |

## What the numbers mean
- **Arithmetic:** one deterministic calculator serves the screens and the workbook. AI never calculates, corrects or approves.
- **Assumptions:** a value the drawings do not give is labelled **Estimated**.
- **Unknowns:** steel that cannot be worked out is listed as missing, never counted as zero.
- **Approval:** only a person approves. Passing tests does not show that a drawing note was read correctly.

## Architecture
React, Vite, TypeScript, PDF.js and IndexedDB. The public site is static files on Cloudflare: no server code, database or AI call.

```
prepared estimate + PDFs -> validate -> review state <-> browser storage
                                            |
                                        calculator -> totals, checks, priorities -> screens
                                            |                      preview -> confirm -> new revision
                                        Excel workbook
```

| Folder | Holds |
|---|---|
| `app/src/engine` | Calculation and measuring rules |
| `app/src/model` | Project format, validation, notation |
| `app/src/review` | State, revisions, checks, priorities |
| `app/src/ui` | Screens |
| `app/src/export` | Excel workbook |
| `app/src/reference` | Our own notes on measuring rules and their search |
| `app/src/synthetic` | Invented example projects |
| `app/extract` | Local scripts that read drawing PDFs |
| `app/scripts`, `app/tests` | Tests, release tools, synthetic fixtures |
| `app/worker`, `app/wrangler.jsonc` | An earlier trial endpoint for AI wording; not part of the public site, switched off |
| `docs` | Measuring rules, reference register, screenshots |

## The local extraction pipeline
Before review, Python scripts read the text and line strokes of the drawing PDFs on the estimator's own computer, one region at a time, and keep each value with its place on the page. Unclear text is left unknown. The scripts were written for one drawing set: they are **not** a general reader for any PDF, and the app does not read new drawings by itself.

## Build and test (Windows)
Tested with Node 22.15.0, npm 11.4.2 and Python 3.13.3.
```
cd app
npm ci
npm run build
npx vite preview
```
Tests, from `app/` in Git Bash. Some compare results with a second program in Python, so create an environment once (no packages needed):
```
cd ..; python -m venv .venv; cd app
sh scripts/test-all.sh
node scripts/smoke.mjs ../output/screens
node --experimental-strip-types scripts/smoke-review.mjs ../output/screens-review
```
The last two drive Microsoft Edge without a window. Running the extraction scripts also needs `pip install -r requirements-extract.txt`.

**Limits to reproduction:** the drawings, the prepared real estimate and the standards are not included, so the real figures cannot be rebuilt from this repository.

## Known limitations
- The real estimate is a draft: some bar groups have no quantity and some are estimated; the delivered workbook lists them.
- The values read from the drawings have not been independently verified by a person.
- Some construction details need the structural engineer.
- No import of arbitrary Excel or CAD files.
- The interface has not been timed with a working estimator.

## AI use
AI coding assistants helped write the code and tests. No AI model runs in the public application.
