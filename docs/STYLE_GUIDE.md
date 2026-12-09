# Minecraft style guide (what makes builds look good, and how to do it here)

This guide is condensed from popular building guides and from studying reference builds (sources at the end).
Claude gets a compact version on demand through the MCP: `view mode=guide topic=principles|plan|walls|roofs|
windows|details|landscape|interior|styles|recipe`. The build tool's palettes (`style NAME`), `mix()`, `frame`,
`scatter`, the extended `roof` and the detailing templates implement these rules, so good results need few tokens.

## 1. The ten principles
1. **Shape first, never a plain box.** L/T footprints, a side wing, a porch, a jettied upper floor, two roof
   heights. Reference builds almost always combine a main volume with a smaller secondary one.
2. **Proportion.** About 4–5 blocks of wall per floor. The roof is as tall as the walls or taller; medieval,
   cottage and nordic roofs are steep. Odd widths (7, 9, 11) give a clean one-block ridge.
3. **Depth.** Nothing flush: posts and beams 1 block proud, windows recessed, roofs overhanging by 1 with braces
   underneath, a plinth at the base, upper floors overhanging the lower one.
4. **Texture with gradients.** Each large surface uses 3–4 blocks of similar shade, ordered light→dark. Darker,
   mossier blocks go low, at corners and where water runs (sills, eaves). Avoid three classic faults:
   *splattering* (skipping shades), *smallpox* (patchy noise from too few blocks) and *sandwiching* (horizontal
   stripes).
5. **Contrast.** Base darker than walls, frame darker than infill, roof darkest or a strong colour. Two or three
   wood types at most; some pairs clash.
6. **Structure you can believe.** Timber posts at corners and every 3–4 blocks, beams at floor and eave levels;
   supports under overhangs; chimneys that go through the roof.
7. **Detail with small blocks.** Trapdoors, stairs, slabs, fences, walls, buttons, lanterns, flower pots. Each
   detail should have a reason (support, light, storage, drainage).
8. **Life around the house.** Paths to every door, bushes against the walls, flowers, a tree, a well, lamp
   posts, clutter (barrels, logs, hay) by doors.
9. **Asymmetry, but balanced.** One chimney, one porch, uneven windows; each facade still feels balanced.
10. **Check.** Fix floating/unsupported blocks (the checker does this) and look once at the end.

## 2. Styles (palettes in `core/styles.js`, load with `style NAME`)
| style | look |
|---|---|
| `medieval` | cobble plinth, stone-brick ground floor, calcite plaster in a dark-oak frame, deepslate-tile roof with dark-oak trim |
| `cottage` | mossy cobble, birch/calcite infill in a spruce frame, steep dark-oak roof, brick chimney, many plants |
| `nordic` | heavy stone plinth, spruce plank walls and log posts, steep dark-oak roof with spruce trim |
| `japanese` | stone plinth, white plaster in dark wood frames, deepslate-tile roof, bamboo doors, gravel paths, cherry |
| `desert` | sandstone with cut/chiseled trim, flat roofs with parapets, acacia accents |
| `elven` | mossy stone base, pale walls, birch frame, teal prismarine roof, flowering leaves |
| `dark` | blackstone/deepslate walls, dark oak, soul lanterns (keep contrast or it becomes a blur) |
| `modern` | white/grey concrete boxes, dark trim, big glass, flat roofs, minimal overhang |

All styles fill the same **role aliases**, so one script can be re-skinned by changing the `style` line:
`F` plinth · `W` wall · `U` upper wall/infill · `P` post · `B` beam · `X` accent · `R` roof stairs · `r` roof slab ·
`K` roof body · `E` roof edge trim · `G` glass · `D` door · `T` trapdoor · `f` fence · `L` light · `O` floor ·
`A` path · `C` chimney · `V` leaves · `Fl` flowers.

## 3. Walls
- Ground floor: a plinth row (`F`) then `W`. Upper floor: `U` infill inside a `P`/`B` frame.
- `frame x1 y1 z1 x2 y2 z2 P every=3 beams=yA,yB out` places posts every 3 blocks and beams at the given levels,
  1 block proud of the wall.
- For a long flat wall, add a pillar every 3–5 blocks, a beam row, or a buttress.
- Weathering: `replace stone_bricks mix(stone_bricks:7,mossy_stone_bricks:3) x1 y1 z1 x2 y2 z2` only near the
  ground, at corners and under windows.

## 4. Roofs
- Default for pitched styles: `roof X1 Z1 X2 Z2 Y R over=1 pitch=2 gable=U edge=E under`
  - `pitch=2` = steep (a full block under each stair row), `pitch=1` = 45°.
  - `edge=E` = contrasting stairs on the gable ends (barge boards), the trim seen on almost every good reference.
  - `under` = upside-down stairs under the eaves for a clean diagonal.
- Cross gables: a lower roof on the wing, ridge perpendicular to the main one.
- Dormers (`tpl dormer`) break up big roof planes; chimneys (`tpl chimney`) rise 1–2 above the ridge.
- Other shapes worth knowing: hipped (slopes on all four sides), gambrel/barn (steep outer, shallow inner),
  A-frame (gable down to the ground), pagoda (layered, contrasting edge trim). Desert/modern: flat roof with a
  slab parapet.
- Roof blocks shouldn't be visible from inside; use stairs/trapdoors as rafters if the attic is open.

## 5. Windows and doors
- Recess the glass by one block and frame it (`tpl window_framed`, `window_arched`, `window_small`).
- Shutters = open trapdoors either side; sill = top-half trapdoor or upside-down stair; hood = stair above.
- 1–2 wide windows, 2–3 blocks apart, aligned between floors; smaller windows upstairs.
- Doors: recessed or under an awning (`tpl awning`) or porch; lanterns either side; steps if the floor is raised.

## 6. Small details that pay off
Trapdoors (shutters, sills, flower-box sides), stairs (hoods, braces, benches, plinth trim), fences (railings,
supports, lamp posts), walls (pillar caps), buttons (rivets), lanterns on chains under eaves, flower pots, barrels,
composters, hay, log piles (`tpl log_pile`), benches (`tpl bench`). Hidden light: lanterns under trapdoors or leaves.
Chimney smoke: a campfire inside the chimney.

## 7. Landscape
- A textured path (`A`) to every door, widening at the door.
- Bushes (`tpl bush`) against the plinth, between windows and at corners.
- `scatter X1 1 Z1 X2 Z2 Fl pct=25` sprinkles grass and flowers, landing only on soil.
- Trees 4–8 blocks from the house, lamp posts every 6–8 blocks along paths, a well, a garden, fences.
- Blend the plot into the terrain; avoid a hard square edge.

## 8. Recipe for a good small house (about 6 build calls)
1. `style cottage`; ground pad and path.
2. Shell: plinth, ground walls, upper walls jettied 1 over the front, clear the inside.
3. `frame … out` on each floor; floor slab between floors.
4. Main roof (`pitch=2 over=1 gable=U edge=E under`), a lower wing roof, `tpl chimney`.
5. `tpl window_framed` / `window_small` on each facade, `tpl door_arched` or `awning`, `tpl dormer`.
6. Interior templates; `scatter` flowers, bushes, a tree, lamp posts; `view mode=check`; one snapshot.
See `examples/styled/` for a worked example.

## 9. Block variation, buildings, paths, level design
Compact versions live in `view mode=guide topic=palette|buildings|paths|trees|climates|loot|leveldesign`.
- Variation: mix 3-4 blocks of similar value on every big surface; dark base, lighter walls, darkest roof; moss and
  cracks low and in shade. Families: stone, wood, plaster, earth, sand, red (terracotta/granite), snow.
- Building roles: the important building is the biggest on the best spot (tavern on the plaza, chapel closing a
  street); smithy by the entrance; farm, barn and windmill at the edge; dock at the water.
- Paths: never straight for long, 3-4 block mixes, ragged edges, they always lead somewhere; light only the safe one.
- Level design: spawn on a vantage point, goal visible from spawn, POIs of rising difficulty with their own climate
  and loot, safe and dense areas alternating.

## Sources
- WesterosCraft building fundamentals: [gradients](https://westeroscraft.com/docs/building/fundamentals/gradients), [exteriors](https://westeroscraft.com/docs/building/fundamentals/exteriors)
- [Minecraft.net: make your houses better](https://www.minecraft.net/en-us/article/make-your-houses-better)
- [CurseForge: top Minecraft roof designs](https://blog.curseforge.com/top-minecraft-roof-designs-to-try/)
- [minecraft.how: Minecraft building styles](https://minecraft.how/blog/post/minecraft-building-styles)
- [Sportskeeda: ways to add depth](https://sportskeeda.com/minecraft/4-best-ways-add-depth-minecraft-build), [building hacks](https://sportskeeda.com/minecraft/best-minecraft-building-hacks)
- [Instructables: medieval house](https://www.instructables.com/how-to-build-a-medieval-house-in-minecraft), [Switchblade Gaming: medieval palettes](https://www.switchbladegaming.com/minecraft/medieval-house-ideas/)
- [Analytics Insight: building hacks](https://www.analyticsinsight.net/gaming/minecraft-building-hacks-that-will-transform-your-worlds)
- Reference images: Bing image results for "minecraft medieval house" and "minecraft cozy cottage" (Brictora tutorials and community builds), studied for shape, roof and detailing patterns.
