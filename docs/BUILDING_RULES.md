# Building rules (for Claude and for writing instructions)

For *how to make it look good* (shape, proportion, depth, palettes, roofs, details) see
[STYLE_GUIDE.md](STYLE_GUIDE.md). This page is about placing blocks correctly.

The MCP server sends a short version of these rules to Claude automatically (server `instructions`).
This page is the full version, plus a list of real mistakes and the guard that now catches each one.

## Coordinates
- x = east, y = up, z = south. North = −z, west = −x.
- Ground and floors at **y=0**; walls start at **y=1**; walls are 1 block thick.
- Coordinates in the viewer (hover, Inspect, notes) are the same model coordinates the scripts use.

## Facing cheat-sheet (`facing=` is Java-style; the server converts to Bedrock)
| block | `facing=` means |
|---|---|
| stairs | the direction you walk to go **up** (roof row on the north edge → `facing=south`) |
| door | the direction you look when placing it; the panel hugs the side you stand on. Front door in a south wall, entered from outside → `facing=north` |
| torch, ladder, wall sign, vine | **away** from the wall it hangs on |
| chest, furnace, smoker, barrel, loom… | the side the front/lid faces |
| trapdoor shutter (open) | away from the wall |
| templates (`tpl … facing=`) | the direction the template's **outside** points (authored facing south) |

## Build order (supports first)
1. Ground → foundation → walls → interior clear (`fill … air`).
2. Roof (`roof` command; `over=1` overhang; walls go up to the eave height).
3. Openings: windows/doors (prefer `tpl window_arched`, `tpl door_arched`, …).
4. Interior furniture (templates: `bed_nook`, `kitchen`, `table_chairs`, `bookshelf_wall`).
5. Attachments last: torches, lanterns, vines, item frames, flowers.
6. Landscape: paths, farmland + crops, trees (`tpl tree_oak`), lamp posts, well.

Later commands overwrite earlier ones in the same cell, so decoration placed late can delete structure
(e.g. ivy replacing a shutter). Place decoration in free cells.

## Support rules (checked by `view mode=check` and after every build)
- Hanging lantern: a block or `iron_chain` directly above. Standing lantern/candle/flower pot: a real block below
  (not a pressure plate, carpet or plant).
- Torches / ladders / wall signs / vines: a solid block behind them.
- Crops need `farmland` below; flowers, grass and saplings need grass/dirt/moss/farmland.
- Doors: both halves (auto-placed by `set`), and free space in front and behind.
- Beds: head and foot (auto-placed). Tall plants: both halves (auto-placed).
- Nothing floating: every block must connect to the ground (roof copies can drag stray blocks).
- At least one light source in enclosed builds.

## Workflow that keeps mistakes (and tokens) low
1. `view mode=notes`: read what the user pinned in the viewer.
2. `view mode=templates`: reuse prefabs instead of hand-placing details.
3. Build in sections (one `build` call each). Read the auto-check lines in each result and fix them right away.
4. `view mode=check` before `file save`. Use `view layer`/`front` for layout, and `snapshot` once at the end.
5. Aliases are case-sensitive: `S` and `s` are different blocks.

## Real mistakes seen so far → guard
| mistake | guard |
|---|---|
| `S`/`s` aliases collided (case-insensitive) | aliases are now case-sensitive |
| main-roof tile copied into the wing overhang (floating) | checker: "not connected to the ground" |
| hanging lantern in the wing with nothing above | checker; `bed_nook` template adds an `iron_chain` |
| lantern standing on a pressure plate | checker: "lantern has nothing below" |
| ivy placed after shutters overwrote them | rule: decoration in free cells; templates own their cells |
| cottage plaster mix with calcite + birch looked speckled ("smallpox") | palettes use 2-4 blocks of similar shade |
| steep-roof gable fill painted over the roof slope | roof gable stops below the roof body |
| recessed window glass floated inside the room | `window_framed` adds a reveal ring |
| world: grass tufts left floating on boulders | `rocks` removes stranded plants; `cover` checks the real block below |
| world: forest trees grew through pasted houses | `paste … pad` clears edits in the footprint + margin |
| long 3x3 chimney towers looked bad | slim `chimney` (2x1 + campfires) and `chimney_roof` (1x1); guide forbids 3x3 |
| village houses placed in a lake | `street`/`paste` skip lots that are mostly water; roads become bridges over water |
| houses buried in an earlier forest | `deforest` the site first; `street`/`paste pad` also clear trees around each lot |
| houses brought their own lawn, trees and paths into the world | village models are built without landscaping; `paste` drops the model's ground layer |
| rebuilding a world kept editing the old copy (`world NAME` created NAME_2) | `world NAME` now replaces the existing model |
| grass left on fences/rocks/cracked roads | automatic plant cleanup after every world build (needs real soil below) |
| vines/doors/torches oriented the wrong way | facing verified against the sample structures; use `facing=` |
| `fill ... outline` on a 1-high box filled the whole field with fence | a flat box is all shell: use `walls x1 y z1 x2 y z2 B` for a ring fence |
| pitch-1 roof floated 1 above the walls (rows step diagonally) | roof `y` = wall top for `over=1`, and give `gable=` so every row is connected |
| ruins left ladders/vines/lanterns hanging on nothing | `ruin` drops attachments whose support collapsed (repeats for chains) |
| neighbouring trees broke each other's vines | vines never replace blocks; unsupported vines are removed after each tree |
| sand "beaches" in dry inland dips | beach rule needs water within 3 blocks |
| lakes cut into high ground became cliff-walled pits | `terrain lake` slopes the banks down to the water over ~9 blocks |
| a trail with one palette painted red sand through a green village | `trail ... style=auto` picks the palette from the climate under each column |

## Writing instructions for Claude (from the viewer)
- Use the **Note** tool (N): click a block (shift+click a second block for a region) and write what to change.
  Claude reads it with `view mode=notes`; **Copy** turns all open notes into one message you can paste.
- Or edit directly with Place / Delete / Box / Replace / Template; the **Commands sent** box shows the exact
  mcb lines, which also work as precise instructions ("run these, then make the roof steeper").
- Good notes say *what*, *where* and *with which block*: "@ 3,2,8: make this window 3 wide with
  white_stained_glass_pane and add a flower box below".
