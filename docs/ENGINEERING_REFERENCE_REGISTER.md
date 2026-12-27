# Engineering reference register

26 December 2026 (P009A). Notes are in our own words. Same IDs as `app/src/engine/rules.ts`.

**Status.** All entries were read by Claude. Ashish then opened the pages with AI-assisted (ChatGPT) guidance on 26 December 2026:

| Class | Entries |
|---|---|
| Personally compared or confirmed by Ashish, AI-guided | REF-01 (the 13 masses; explicit statement of a personal comparison), REF-06 (Table VIII only), REF-09 (least tails) |
| Personally inspected with AI guidance and found to match; not classed as independent verification | REF-02, 03, 04, 05, 08 |
| Not checked by a person | REF-07, 10, 11, 12, 13 |

A rule stays provisional until every page it cites is personally confirmed, so no rule changes state yet. A confirmed page does not show that the clause applies to this project. See also `ENGINEERING_VERIFICATION_MAP.md`. "Image" means the page picture was read; "text" means the PDF's text layer was read and was clear.

## References

| ID | Source | Type | What it says | Applies when | Limits | Read from | Rules |
|---|---|---|---|---|---|---|---|
| REF-01 | IS 1786:2008, Table 1 with 6.2, 7.2.1. PDF p.14 | Nominal property | Nominal area and mass per metre for 13 bar sizes, 4 to 40 mm. Based on 0.00785 kg per mm² per metre | High-strength deformed bars | Nominal, not weighed. Real bars may differ by a few percent (Table 2) | Image, all rows | RUL-09 |
| REF-02 | IS 1200 (Part 8):1993, 11.1. PDF p.9 | Measurement standard | Bars are measured by length and converted to mass. Hooked ends, cranks and bends are part of the item. Authorised overlaps and chairs or separators are measured | Bill of quantities measured to IS 1200 | The contract may say otherwise. "Authorised" qualifies overlaps and may also cover chairs | Text; re-read from the public archive copy | RUL-05, RUL-08, RUL-18 |
| REF-03 | Same, 11.3. PDF p.9 | Measurement standard | Binding wire is not measured; it is included in the item's description | As REF-02 | – | Text | Scope |
| REF-04 | Same, 3.5, 3.5.1, 3.7, 3.7.1. PDF p.7 | Measurement standard | Work is measured net, as fixed. Reinforcement lengths to the nearest 5 mm. Mass per metre from the Indian Standard. Final mass of each category or section to the nearest 1 kg | Unless otherwise stated | Does not say what a category is, which length is rounded, or which way an exact half goes | Text; public archive copy, identical file to the local one | RUL-16, RUL-17 |
| REF-05 | IS 2502:1963, Table II and Fig. 1. PDF p.10–11 | Measurement standard | Length to add for a half-round hook or a right-angle bend: 9, 11, 13, 17 and 5, 5.5, 6, 7 bar diameters for inside radius 2, 3, 4, 6 diameters. At least 75 mm | Hook or bend with a 4-diameter tail | Written for older steels; for others "with modifications as necessary" | Image | RUL-14, RUL-15 |
| REF-06 | IS 2502:1963, Table VIII and 3.3. PDF p.10, 17 | Measurement standard | Closed tie: 2 × (A + E) + 24 bar diameters with 135° hooks, + 20 with 90° hooks. Tail at least 8 diameters | **A and E are inside dimensions** | Approximate | Image | RUL-13 |
| REF-07 | IS 2502:1963, 5.1.1. PDF p.10 | Fabrication practice | Cut lengths are rounded up to the next 25 mm | Ordering and cutting | Not a measured quantity; not used | Text | None |
| REF-08 | IS 456:2000, 26.4.1. PDF p.59 | Detailing requirement | Nominal cover is to **all** steel, links included, and is the value shown on drawings | Members designed to IS 456 | The drawing's own definition comes first | Text | RUL-02, RUL-13 |
| REF-09 | IS 456:2000, 26.2.2.4(b). PDF p.56 | Detailing requirement | A tie is anchored by a 90°, 135° or 180° bend with a tail of at least 8, 6 or 4 diameters | Stirrups and ties | A minimum, not the drawing's value | Text | RUL-13, RUL-14 |
| REF-10 | IS 456:2000, 26.2.5.1. PDF p.58 | Detailing requirement | How minimum lap length follows from development length, bar size and position | Only when the drawing gives no lap | Needs concrete grade and stress. Not calculated in the app | Text, partly garbled | None |
| REF-11 | IS 13920:2016, 6.3.1 and Fig. 4. PDF p.8 | Detailing requirement | 135° hook with a tail of 6 diameters, at least 65 mm | Where IS 13920 applies (REF-13), whether or not the drawings name it | Beams clause; the column clause was not read. A requirement on the design, never a value to assume when measuring | Image | None |
| REF-12 | SP 34 (S&T):1987, Table C-2. PDF p.237 | Handbook | A second BIS table of nominal mass | Cross-check only | Guidance | Text, partly garbled | RUL-09 |
| REF-13 | IS 13920:2016, clause 1.1.1 | Scope | Applies to lateral load resisting RC systems in seismic zones III, IV and V; optional in zone II | Set by the site's zone and structural system | **Seen only in unofficial copies returned by search.** Check against BIS | Public search, secondary | None |

## Seismic applicability: not determined

| Question | Evidence needed | State |
|---|---|---|
| Which zone is the site in? | Design basis, drawing notes, or the IS 1893 (Part 1):2016 map | **Open** |
| Is the frame part of the lateral load resisting system? | Structural design basis | **Open** |
| Does the design name IS 1893 or IS 13920, or state ductile detailing? | General notes | **Open.** A local keyword count found nothing, but most drawing pages have no readable text, so this proves nothing |

Zone III, IV or V: IS 13920 is expected to apply even if unnamed. Zone II: only if the design adopts it.
Four different things: **measurement** counts the steel as drawn; **detailing** is what the code asks to be drawn; **design compliance** is the designer's responsibility; **engineering verification** is a qualified person's review. This app does the first. If drawn steel seems to differ from an expected detail, it raises a question and changes nothing.

Public reports say the 2025 revision of IS 1893 was withdrawn in March 2026 and the 2016 edition applies (secondary sources, not confirmed on a BIS page). The local copy of IS 1893 is the older 2002 edition.

## Editions and amendments

| Standard | Copy on this computer | Later changes found in public search | Effect |
|---|---|---|---|
| IS 1786:2008 | Amendment 1 (2012). It adds 45 and 50 mm; our rows are unchanged | Amendments 3 (2017) and 4 (by 2019) exist; a fifth revision was in draft in 2025 | Contents not seen. A change to nominal mass is unlikely but not ruled out |
| IS 456:2000 | Amendments 1 and 2 | Amendment 6 (2024) is listed by a retailer | Contents not seen |
| IS 2502:1963 | No amendment seen | Listed as reaffirmed; sources disagree on details | None known |
| IS 1200 (Part 8):1993 | Amendment 1 (2002); does not change clause 11 | BIS page: reaffirmed 2022 | None known |
| IS 13920:2016 | Amendments 1 and 2 | Not checked | Clause used only if it applies |

Most BIS pages could not be opened from here, so amendment status is **not confirmed**.

## Nominal mass: four checks

| Check | Result |
|---|---|
| Standard's page image, all 13 rows | Read |
| π/4 × d² × 0.00785, all rows | Within 0.6% (three-figure rounding) |
| SP 34 Table C-2 | Agrees for every size readable in both |
| Ashish, against the printed table, all 13 rows (AI-assisted guidance) | No differences |

The first three are software checks. The last is the person's check: `checkedBy` is set in the newest private project, so the table no longer blocks approval.

## Relationships, not clauses
No standard is claimed for: number of bars from spacing (RUL-01), shared zone boundary (RUL-03), adding named parts (RUL-05), or the bend geometry itself. IS 2502 is used to **confirm** the geometry.

The common site rule "deduct 2 diameters per 90° bend, 3 per 135°" was not found in the standards here. The 90° value matches geometry for a 2-diameter radius (2.07). See ASM-05.

## Reading problems
- The IS 13920 text layer uses broken character codes: a text search finds nothing and gives no warning. Page images only.
- IS 1786 text shows 0.888 as "0.88S"; IS 2502 Table II and IS 456 equations are scrambled. Page images used.
