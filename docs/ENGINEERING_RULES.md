# Engineering rules in the calculator

Engine 1.3.0, ruleset 1.6.0, 27 December 2026. Code: `app/src/engine/` (`rules.ts` holds the same IDs, for Excel, evidence and reference search). These are measuring rules, not design rules.

**All rules pass their tests. Rules that cite a REF are provisional** until a person has checked the page. A missing, unknown or unverified input always blocks approval. References: `ENGINEERING_REFERENCE_REGISTER.md`. Assumptions: `ASSUMPTIONS_REGISTER.md`.

## Rules

| ID | Rule | Kind | Source | Confirm on the drawing |
|---|---|---|---|---|
| RUL-01 | Bars by maximum spacing: `round up (distance between end bar centres / spacing) + 1` | Geometry | None claimed | A bar exists at both ends |
| RUL-02 | Footing: distance = width across − 2 × clear cover − 1 bar diameter | Geometry | Cover meaning: REF-08 | End bars sit at the clear cover |
| RUL-03 | Several zones: add all spaces, then add 1 | Geometry | None claimed | Zone lengths, first bar position |
| RUL-04 | Stated count: use the drawing's number. Never convert between count and spacing | Drawing | – | – |
| RUL-05 | Cutting length = sum of named parts. No defaults | Geometry | Hooks, bends and laps are measured: REF-02 | Nothing left out |
| RUL-06 | Closed tie, stated hook: 2 × width + 2 × depth − 8 × cover + 2 × hook − total bend deduction | Convention | None claimed | What the hook length is measured from |
| RUL-07 | Cross link, stated hook: width or depth − 2 × cover + 2 × hook − bend deduction | Convention | None claimed | As RUL-06 |
| RUL-08 | Mass = bars × cutting length / 1000 × kg per metre | Convention | REF-02 | – |
| RUL-09 | Real projects use the nominal mass table with a named checker. d²/162 is for synthetic data only | Nominal property | REF-01, REF-12 | Bar type |
| RUL-10 | A bar through several members is measured once | Safeguard | – | Which spans it runs through |
| RUL-11 | An unknown or impossible input gives no quantity and a named reason. A stated zero stays zero | Safeguard | – | – |
| RUL-12 | Version 2: the calculator adds unrounded values. Only the measurement view (RUL-16, 17) rounds | Safeguard | – | – |
| RUL-13 | Closed tie along the bar: 2 × width + 2 × depth − 8 × cover + 2 × tail + 1.4248 × r − 3.2876 × d | Geometry | Confirmed by REF-06, REF-09 | Radius, tail, 135° hooks |
| RUL-14 | Cross link along the bar: outside length + 2 × tail + bend terms for 90°, 135° or 180° | Geometry | Confirmed by REF-05 | Radius, tail, both angles |
| RUL-15 | Right-angle end: outside leg − (0.4292 × r + 1.2146 × d) for each bend | Geometry | Confirmed by REF-05 | Leg is an outside dimension |
| RUL-16 | Measured view: each cutting length to the nearest 5 mm, exact half up | Convention | REF-04 | Rounding applies to each cutting length |
| RUL-17 | Version 2. Measured view: mass of each category (member kind and bar diameter) to the nearest 1 kg. The total is the sum of the rounded rows | Convention | REF-04 | – (category accepted provisionally, DEC-026) |
| RUL-18 | Chairs and separators are measured, or left out by a named decision. Undecided = total incomplete | Convention | REF-02 | Which are authorised, number, shape |
| RUL-19 | Outside length of an inner tie = (spaces it covers / all spaces on that face) × (side − 2 × cover − 2 × tie − main bar) + main bar + 2 × tie. It uses the largest main bar | Geometry | – | The drawn shape, and that bars are equally spaced |
| RUL-20 | A bar through several spans is measured once, span by span, to the middle of each shared support. Each span owns its share; the shares add up to the whole bar | Measurement convention | – | Which spans the bar runs through, and where it is lapped (laps are not drawn) |
| RUL-21 | Extra beam bars end at the printed distance from the support **centre**. A bar inside a span = centre to centre − both distances | Geometry | – | Centre or face: the drawing geometry supports the centre, no person has checked it |
| RUL-22 | A beam bar goes a full anchorage length past the face of its last support. A free end stops at the cover | Drawing requirement | – | The development length, and whether the column detail also applies where a beam rests on a beam |
| RUL-23 | Tie of a round column = π × (diameter − 2 × cover − tie) + 2 hooks of 135° | Geometry | – | Separate closed circles, not a spiral; whether the ends overlap |
| RUL-24 | Third leg of a three-legged stirrup = depth − 2 × cover + 2 hooks of 135°, one at every stirrup position | Geometry; the shape is assumed | REF-05, REF-09 | What stands inside the outer stirrup. The notes give the number of legs only, so this steel is always shown as an estimate |
| RUL-25 | Straight link inside a round column, round two opposite main bars = diameter − 2 × cover + 2 hooks of 135°, one at every tie | Geometry | – | That the straight lines of the drawn section are links. Where the schedule note asks for something else, the steel is shown as an estimate |

## Dimension conventions
| Rule | Inputs | Result |
|---|---|---|
| RUL-06, 07 | Outside sizes; `hook` = whole hook allowance; `bendDeduction` = bends not already in it | A stated convention, not a traced centre line |
| RUL-13, 14 | Outside sizes; inside bend radius; `hookTail` = straight part after the bend only | Centre-line length |
| RUL-15 | Leg to the outside of the bar | Centre-line length |
| Inner tie given inside | `ringInsideWidth/Depth`; two bar diameters are added per side | Same as outside sizes |

A rule may not use both `hook`/`bendDeduction` and `hookTail`/`bendRadius`, or both `endBend` and `endLeg`: the file is rejected. The app cannot tell whether a number typed as "outside" was really inside; the field name and label say which is meant.

## Quantity views
| View | Where | Rounded? |
|---|---|---|
| Raw geometric length and mass | `calculate()` | No |
| Measurement basis | `measure()` | Length per bar to 5 mm, mass per category to 1 kg |
| Screen display | `units.roundKg` | 2 decimals, display only |
| Shown figures (`kg()` in `ui/bits.tsx`, cell format in Excel) | Two decimals, for display only. Totals are added from exact values and rounded last, so shown parts can differ from the shown total by a hundredth | Display only |
| Excel (`export/boq.ts`) | Live formulas on unrounded values. The rounded view of `measure()` stands beside the exact sum as fixed numbers in “By diameter” | Exact columns: no. “Rounded for a bill”: as Measurement basis |

One category is a member kind and a bar diameter, for example "footings, 12 mm" (`measure(e)`). Ashish accepted this as the provisional reporting convention (DEC-026). The standard does not define a category. Grouping by diameter alone is still available and can give a total a few kg different.

## Cover to the tie or to the main bar
`closedTies` and `crossLinks` take `coverTo`: `tie` (the default, cover to the outermost steel) or `main-bar`. With `main-bar` the tie is one tie diameter bigger on each side, because it wraps outside the main bars. An 8 mm tie becomes 64 mm longer. The choice comes from the drawing; do not rely on the default for a real project (DEC-027).

## Chairs and separators
Record them as bar groups (count × sum of named parts) and set `supportSteel.status` to `measured`. A missing dimension or count leaves the group unresolved. To leave them out, set `excluded` or `none-required` with a name and reason; the reason is shown with the total. A real project with no record has an incomplete total and cannot reach final approval. Set in the project file; there is no screen for it yet.

r = inside bend radius, d = bar diameter, tail = straight part after the bend. RUL-06 and RUL-13 are alternatives: use the one that matches how the drawing gives the hook, never both.

## Where RUL-13 to RUL-15 come from
A bend uses up (r + d) of each side it joins and adds an arc of angle × (r + d/2). For 90° that is a loss of 0.4292r + 1.2146d. A tie has three 90° corners and two 135° hooks.
`app/tests/derive_bends.py` finds the same lengths by walking the bar in tiny steps, with no shared formula. It also gives all ten IS 2502 allowances we compared, within half a bar diameter.

## Audit of engine 1.0.0

| Method | Finding | Action |
|---|---|---|
| Mass table | A table with no checker recorded counted as checked (ISS-020) | Fixed |
| Mass table | A tenfold typing error was accepted (ISS-021) | Refused beyond 2% from diameter × density |
| Ties, links, bent bars | Cover larger than the member could still give a weight, because hooks made the total positive (ISS-022) | Each side is checked alone |
| Ties, links | "Hook" could mean two different lengths, 5 to 9% apart | RUL-13, RUL-14 added; RUL-06, RUL-07 kept. The 5 to 9% figure is for one tie in one invented example |
| Footing bent ends | One lump length, with no link to the drawn leg | RUL-15 added |
| Counts, zones, shared bars, sums, unknowns | No fault found | None |

## Not supported yet
Cranked and bent-up bars, tapered or stepped footings, spirals (round closed ties are supported, RUL-23), open or U-shaped ties, ties with 90° hooks, diamond ties. A group without a rule stays unresolved. A value the drawing does not give may be filled only by a stated assumption, tested or not (DEC-052 lists which) (`gapFill`, or `estimate` on a rule); its steel is then shown as an estimate, apart from the measured steel. Development length is never calculated.

The diameter guard (whole number, 4 to 50 mm) only catches typing errors. A real project also needs the size to be in the mass table.

## Building groups from schedules (P009CD)
`app/src/model/schedules.ts` turns schedule rows into bar groups. It holds names and conventions, never project values.
- **Footings:** "steel // to B" runs along B and is spaced along L, and the reverse. Each direction is its own group.
- **Column main bars:** each bar size is its own group. Cutting length = storey height + one lap. Starter bars below the plinth are left out and said so.
- **Ties:** `8 5@100+@150+5@100` gives three zones that share their boundary tie. `endZoneCounts` says whether 5 counts ties or spaces.
- **Inner ties:** only when the drawn section has been matched to the schedule note. Otherwise the group has no rule, the total is incomplete, and the review queue asks.
- **Shared values:** cover, height, laps and bends of all footings or all columns sit on one common type, so each is asked and corrected once. A type or a member may override them.

## Building groups from beam elevations (P009E)
`app/src/model/beams.ts`. Names and conventions only, no project values.
- **Length of a bar:** clear spans + widths of the supports it crosses + an anchorage at each end support. A bar that carries on stops at the middle of the shared support, and the next span takes over there.
- **Extra bars:** printed distances from the support centre. Over a support they are added; inside a span they are taken off the centre-to-centre length.
- **Stirrups:** zones between the support faces. The number at each end counts stirrups. The outer closed stirrup is always calculated. A **third** leg is estimated as one straight link (RUL-24, shape assumed, always marked Estimated). **Four or more** legs: the inner legs have no rule and the beam stays incomplete.
- **Unknown support:** only the bars that need its width stay unresolved.
- **Repeated marks:** each place is a member with its own length; the bar notes are shared and asked once.
