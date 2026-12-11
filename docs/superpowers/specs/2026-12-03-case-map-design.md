# Case map: one picture of every case

Status: draft for approval · 2026-12-03 · web app (`apps/web`)

## Intent

Investigators should be able to grasp the shape of any case at a glance. They need to see who gave statements, who and what those statements talk about, where things are said to have happened, and where the accounts differ or agree. From that picture they should be able to jump straight to the exact words and the leads behind it.

TruStory draws the picture automatically for every case, the demo and real ones alike, from data it already has. The Leads, Timeline and Statements pages answer narrower questions. The map is the overview that ties them together and makes the case easier to understand.

## What the user picked, and why

Three options were mocked up with the Hardy Street demo data (mockup: `graph-options-v2.html` in the session's scratchpad):

- **A. Case map (picked).** Three columns read left to right like a sentence: who gave a statement → who or what it's about → where. Hot spots carry ≠ / = / ? counts. Selecting anything traces its lines and fades the rest.
- **B. Accounts web.** Accounts in a row, with arcs above for leads that differ and arcs below for leads that agree, each labelled with its topic. It is the easiest to read at a glance, but people, places and things appear only as words on the lines. It may later become a small summary on Overview. That is not part of this work.
- **C. Evidence grid.** Topics down the side, accounts across the top, exact quotes in the cells. It is the easiest to read closely, but it's a table rather than a picture, and it needs claims grouped into topics, which the app can't do yet.

A wins because it is the only option that shows everything (people, things, places and the agree/differ hot spots) as one picture, and its layout is fixed, so the same case is always drawn the same way.

Rejected outright: the old app's moving network graph (Cosmograph). It tangles as a case grows, motion fights the calm "printed page" feel, its licence (CC BY-NC) is non-commercial, and its mockup misused the agreement green for ordinary nodes.

## Goals

1. **Every case, automatically.** The map is built on each render from the open case's `STATEMENTS`, `CLAIMS`, `FINDINGS`, `PEOPLE` and the reviewer's decisions, the same way `Timeline.tsx` does it. It needs no extra data entry.
2. **Three columns**, each a list of nodes:
   - **Accounts**: one node per approved statement. Shows the person's name (serif), then "Interview 3 · subject" (sans, muted).
   - **About**: one node per person or thing that claims are about. It holds:
     - every person in `claim.subject`;
     - every thing in `claim.about`, using the same normalisation as the timeline's `thingKey`, so "the blue van" and "a van" are the same lane;
     - one shared node, **Not identified yet**, for claims with neither.
     Shows the name, then "10 claims from 5 accounts".
   - **Places**: one node per distinct `claim.place` string (exact match), with a square marker sized by claim count (8–16px), the name and "14 claims". *Builder's call, settled:* generic place words that mean something different for each speaker ("home", "my house", "my place", "work", "the store", "the car") are keyed per subject and labelled with the owner, for example "Home (Marcus Hale)", so two people's homes never merge into one node.
3. **Lines (edges).**
   - Account → About: one line per (statement, subject) pair. Its width grows with the number of claims, from 1px up to 6px.
   - About → Place: one line per (subject, place, **polarity**), sized the same way. So "was there" and "says not there" claims about the same pair are two lines: solid, and **dashed** for the denial ("I was never at Mike's"), whose words in the panel and `aria-label` say "says not at". In the demo, Marcus → Mike's House has both: M4 solid, X2 dashed. *(Settled after review: one line per pair would have hidden the case's clearest affirm/deny conflict.)*
   - Dashes mean denial and nothing else, and only on About → Place lines. Account → About lines have no polarity.
   - Each line is a smooth curve. Lines leave the right edge of their source and enter the left edge of their target.
4. **Hot spots.** Nodes in the About and Places columns that have open leads show a second row of detents with counts: "≠ 4 differ", "? 1 closer look", "= 4 agree". A lead counts while it stands: open, confirmed or needs follow-up (the existing `stillStands` rule). Dismissed or benign/reconcilable leads drop out of the counts. Each lead is classified with the existing `relationOf`, so the map matches the rail on the Leads page.
   - **Which leads count on a node** *(settled after review)*: a lead counts on a node when **either of the two claims it cites** is on that node. That is, the claim's subject or thing for About nodes, its place for Places nodes, and its statement for Accounts. A lead counts once per node even if both claims are there. `finding.subjectId` is not used, so the counts always equal the leads the panel lists. In the demo this gives Dana Whitfield 10 claims from 5 accounts with ≠ 4, ? 1, = 4.
5. **Same time, two places.** When a standing `TEMPORAL_OVERLAP` lead's two claims are about the same subject but name different places, a small ≠ detent sits between that subject's two place lines, with the words "same time, two places".
6. **Select to trace.** Clicking a node, or pressing Enter or Space on it, selects it. Clicking it again or pressing Esc clears the selection.
   - **What stays lit:**
     - for an account: its subjects, and the places those subjects are given *in that account's claims*;
     - for a subject: every account that mentions it and every place it is given;
     - for a place: every subject placed there and the accounts that say so.
   - Everything else fades to about 30% opacity.
   - Lit lines take the evidence colour of their claims, in priority order: vermillion if any claim on the line is in a standing conflict ("Accounts differ"), **ink, solid and slightly heavier** for a closer look, green if only in agreements, otherwise ink at normal weight.
   - **Glyph and word on lit lines** *(settled after review)*: each lit line that is vermillion, green or closer-look carries its 16px detent glyph (≠ ? =) at its midpoint. The words come from the panel and the node's `aria-label`. No text labels sit on lines. Only the selected node's lines are lit, so the glyphs rarely collide, and a collision is acceptable.
   - At rest, with nothing selected, all lines are neutral (`rule-strong`). The hot-spot counts carry the evidence colour, so the resting picture is calm.
   - Hovering previews the same tracing without selecting.
   - The selection lives in the URL (`?node=person:dana`, `thing:van`, `place:<name>`, `account:st3`), so it can be linked to and survives back/forward navigation.
7. **What's selected (panel below the map)**, styled like the timeline's "Exact words" panel:
   - **Subject:** the name, the sentence "10 claims from 5 accounts", the counts, then its claims grouped by account. Each claim shows the account name as an apparatus label, the exact quote in serif and a link to it in the statement (`sourceLink`). The leads citing any of those claims follow, as `FindingRow`s.
   - **Account:** the person and role, an "Open the statement" button, its claims grouped by subject, and its leads.
   - **Place:** who is placed there and by which accounts, with quotes, its leads, and the same-time note if one applies.
   - **Nothing selected:** one muted sentence: "Select anyone or anything on the map to see the exact words and the leads behind it."
8. **Honest states** (product principle: show the state honestly).
   - Statements waiting for a transcript check aren't on the map. A notice says so and links to the check, for example "Interview 7 is waiting for a transcript check, so it isn't on the map yet. Check it".
   - With no statements, the page says to add one and links to Add a statement.
   - With statements but no claims, the page says that, and still draws the account nodes.
9. **A list version.** A disclosure below the panel, "Read the map as a list", renders the same model as nested lists: each subject → its accounts with quotes → its places. Screen-reader users and anyone who prefers text get it in full.
10. **Where it lives.** A new case tab **Map**, between Timeline and Statements. The route is `/cases/:cid/map` and the page `h1` is "Case map". Its intro sentence: "Who gave a statement, who and what it's about, and where. Select anything to trace it."

## Non-goals

- No moving or physics layout, and no drag-to-rearrange.
- No geographic map or OpenStreetMap. Places are names.
- No time axis. That's the Timeline's job.
- No editing from the map, and no merging people or places.
- No cross-case links.
- No export or printing of the map in this round.
- No accounts-web summary on Overview in this round.

## Anti-goals: a failure even if it works

- **A hairball.** If the picture of a 15-statement case is a tangle at rest, it has failed.
- **Implying guilt.** Nodes are never sized or coloured by how many conflicts touch them. Size follows claim counts (attention), never "suspicion". The words follow the copy deck ("Accounts differ", never judgement words), and the banned-word test (`npm test`, P8) must keep passing.
- **Colour as the only signal.** Every coloured line or count comes with its glyph (≠ = ? –) and words, per the Glyph-and-Word Rule.
- **A new dependency.** No d3, Cosmograph or graph library. The layout is our own small, deterministic code.

## Constraints

- **Design system.** Reference Edition: ink on bone, square corners, hairlines, no shadows, Source Serif for names and quotes, Source Sans for controls and data. Tokens are in `src/styles.css`. Per the spec, account nodes carry a small **statement-blue** square marker, and About and Places nodes carry an **entity-sky** square marker. Vermillion and green are for differ and agree only.
- **Accessibility, WCAG 2.2 AA.**
  - Every node is a real focusable control, `role="button"` with `aria-pressed` and an `aria-label` that reads as a sentence, for example "Dana Whitfield: 10 claims from 5 accounts; 4 leads differ, 1 needs a closer look, 4 agree".
  - Focus shows the 3px focus-blue ring, as on the timeline marks.
  - Esc clears the selection.
  - Targets are at least 24px.
  - Under `prefers-reduced-motion`, nothing animates. Fades are opacity changes of at most 160ms otherwise.
- **Performance.** It must stay smooth for a case of about 20 statements, 60 subjects and 300 claims. That is plain SVG, rendered from a memoised model.
- **Big cases.** When the About column would have more than 25 nodes, subjects with one claim and no standing lead fold into one node, "Mentioned once · N". Selecting it lists them in the panel. The Places column folds the same way above 15 nodes.
- **Width.**
  - At 900px and wider, the map fills the page width.
  - Below 900px, the SVG keeps a minimum width of about 900 units and scrolls sideways inside its frame, as the timeline does. The panel below stays readable at any width.
  - A phone-specific layout is out of scope this round and is a known limit.

## How it gets built (decided)

- **Pure model and layout in `src/lib/casemap.ts`**, with no React. `buildCaseMap(statements, claims, findings, reviews)` returns a single object:
  - the three columns of nodes, each with id, kind, label, meta, claim ids, counts and computed y/height;
  - the lines, each with from, to, claim ids, width, negated flag and relation;
  - the "same time, two places" markers.
  It reuses `statusOf`, `relationOf` and the timeline's `thingKey`. Move `thingKey` and `laneOf` into `casemap.ts` or `api.ts` and import them in `Timeline.tsx`, so the two pages can't drift. `relationOf` lives in `components.tsx`, which `npm test` can't import, so move it into `api.ts` first and re-export or import it from there.
- **Fixed ordering** to keep lines tidy, the same on every render:
  1. About nodes by claim count, most first, ties by name. "Not identified yet" and "Mentioned once" go last.
  2. Accounts by the average position of the subjects they mention, ties in statement order.
  3. Places by the average position of the subjects placed there, ties by claim count.
  One extra pass of step 2 then step 3 is allowed if it reduces crossings. No randomness.
- **`src/pages/CaseMap.tsx`** renders the SVG from the model, plus the panel, the notice and the list version, reading the selection from the URL. It reuses `Detent`, `FindingRow`, `ClaimSource`, `Chips`, `sourceLink` and the `.who` / `blockquote` styles.
- Route in `src/main.tsx`, tab in `src/pages/Layout.tsx` and styles in a new "Case map" section of `src/styles.css`. All new on-screen words go in `src/lib/language.ts`.
- **Tests** in `src/checks.test.ts`, run with `npm test` on the demo case:
  - each claim lands in exactly one account→subject line, and in one subject→place line if it has a place;
  - Dana's node has 10 claims from 5 accounts and counts ≠ 4, ? 1, = 4;
  - every lead counted on a node is one the panel lists for that node;
  - dismissing F1 drops her differ count to 3 and removes the same-time marker;
  - the pending Interview 7 is absent;
  - claim T3 lands in "Not identified yet";
  - Marcus → Mike's House is two lines, solid (M4) and dashed (X2);
  - Marcus's "Home" becomes "Home (Marcus Hale)";
  - ordering is the same across two calls.

## Left to the builder

- Exact column x positions and node heights (the mockup used 20–250 / 440–700 / 880–1100 in a 1120-wide view box), gaps, and how lines spread their attachment points along a tall node so they don't all meet at one point.
- How long names truncate: an ellipsis plus the full name in the `aria-label` and a `<title>`.
- Arrow-key movement between nodes in a column. Nice to have, not required.
- Whether hovering a line, not just a node, previews anything.
- Whether Overview gets a "See the case map →" link.
- The rest the reviewer listed as theirs to decide: positions, ordering ties, the "Mentioned once" node's lines and URL id, the line-width scale, and the colour when a selection covers only part of a line.
- The `README.md` line describing the Map tab.
