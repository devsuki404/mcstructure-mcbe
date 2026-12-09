# World builder (terrain, trees, villages → .mcworld)

Inspired by WorldEdit and game-engine terrain tools. Everything is a command in the same `build` script language,
so Claude (or the viewer console) can sculpt a whole world in a few calls. `view mode=guide topic=world` gives
Claude the command list; `topic=worldrecipe` gives the step-by-step recipe.

![valley](world_valley.jpg)

> If double-clicking a `.mcworld` does nothing (no app registered for it, which happens with the Windows GDK
> version), use `file save install=true` or extract the file into your `minecraftWorlds` folder.

## How it works
- A **World** model stores terrain as a heightmap plus per-column materials (surface, filler), water level and
  biome. Blocks below the surface (stone, deepslate, ores, bedrock) are generated on the fly, so a 2048×2048 world
  stays small in memory.
- Trees, rocks, plants, paths and pasted buildings are **voxel edits** stored sparsely per 16³ subchunk.
- Every normal build command (`set`, `fill`, `tpl`, `roof`…) also works inside a world. `top(x,z)` gives the
  surface height in expressions, e.g. `tpl well 200 top(200,170) 170`.
- `file save` on a world writes `output/NAME.mcworld`. Opening it imports the world into Minecraft. The world uses a
  void generator outside the built area, and built chunks are marked finished so the game won't regenerate them.

## Commands
```
world NAME [size=256|w= d=] [seed=1|text] [preset=plains|hills|mountains|islands|valley|flat] [sea=62]
terrain gen [preset=] [seed=] [base=] [amp=] [scale=] [ridge=] [sea=] [snow=]
terrain raise|lower X Z R [h=4]     terrain smooth X Z R [it=2]     terrain flatten X Z R Y
terrain mountain X Z R H            terrain crater X Z R D
terrain noise|terrace|erode X1 Z1 X2 Z2 [amp= scale= | step= | it=]
terrain river x,z x,z ... [w=4] [depth=3]       terrain lake X Z R [depth=4] [y=]
terrain paint X Z R B [on=grass_block] [edge=0.6]  terrain path x,z x,z ... B [w=3]
terrain auto [X1 Z1 X2 Z2]   terrain sea Y   terrain biome X Z R NAME
tree TYPE X Z                       forest X1 Z1 X2 Z2 oak:3,birch:1 [spacing=5] [density=0.7] [maxslope=2] [minh=] [maxh=] [biome=]
cover X1 Z1 X2 Z2 B [pct=30] [on=grass_block]   rocks X1 Z1 X2 Z2 [count=8] [size=2] [B=mix(...)]
paste MODEL X Z [rot=0|90|180|270] [pad] [margin=3]   (pad = level the ground and clear trees around)
```
Tree types: oak, birch, spruce, pine, dark_oak, big_oak, jungle, acacia, cherry, dead, bush, azalea.
Materials follow height/slope rules (sand beaches, gravel/clay sea floor, stone on steep slopes, snow above the
snow line); `paint`/`path` override them and survive later terrain edits.

## Climates, mesas and natural trails
- `world NAME preset=desert|badlands|canyon|swamp|tundra|jungle|archipelago` (plus plains hills mountains islands valley flat);
  `climate=` sets the material rules for the whole map, `terrain climate NAME X Z R [edge=0.35]` paints a region with a ragged edge.
- Climates: temperate, desert (sand/sandstone), badlands (red sand tops, striped terracotta strata in every cliff), snowy
  (snow, stone faces, water freezes to ice), swamp (mud/clay, shallow water), jungle (podzol/moss), savanna (coarse dirt).
- `terrain mesa X Z R H [tiers=2]`: flat-topped butte with a noisy outline and steep sides; looks best in badlands.
- `trail x,z x,z.. [w=3] [style=auto] [lights=N]`: A* over the heightmap (avoids steep slopes, water, buildings and trunks),
  meanders, ragged mixed edges, boardwalks over water, light grading. `style=auto` follows the climate per column.
- `cover ... onwater` puts lily pads (or anything) on still water.
- 22 tree types (`view mode=guide topic=trees`), 8 building templates with loot (`topic=buildings`, `topic=loot`).

## Example map: Embervale (game level design)
`examples/embervale/1-6`, rebuilt by `MCB_PORT=3518 bash scripts/build-embervale.sh` (about 2 s of build time,
5 MB .mcworld). 640x640: spawn camp with a watchtower on a SE hill overlooking the village hub (tavern, chapel,
smithy, market, houses, farm, barn, windmill, dock); lit trail to the hub; natural trails to 4 points of interest
of rising danger, each with its own climate, landmark and loot tier: forest shrine (ruined chapel, dungeon loot),
swamp tower (temple), badlands outpost under the mesas (outpost), frozen summit tower on the highest peak (buried
treasure). See `view mode=guide topic=leveldesign`.

## Cities, villages and ruins
```
road x,z x,z.. [w=5] [style=asphalt|cobble|stone|dirt] [walk=2] [lamps=16] [lamp=street_lamp|lamp_post] [decay=0..60]
street x1,z1 x2,z2 MODEL[,MODEL..] [side=both|left|right] [gap=3] [setback=2] [w=5] [walk=2] [skip=a-b]
apartment X Y Z W D FLOORS [style=concrete|brick|quartz|terracotta|ruined] [face=s|n|e|w] [roof=flat|garden]
ruin x1 y1 z1 x2 y2 z2 [pct=25] [moss=35] [vines=20] [webs=6] [debris=40]
deforest X1 Z1 X2 Z2
templates: street_lamp car car_wreck bus chimney (slim 2x1) chimney_roof (1x1)
```
- `road` grades a smooth profile along the path, paints the surface, raises the sidewalks by a slab (curbs),
  dashes a yellow centre line (asphalt), clears trees, places lamps on alternating sides and turns into a
  **bridge** (deck and railings) where it crosses water. `decay` cracks it and lets grass grow in soil cracks.
- `street` lines buildings up along a straight road. Fronts (+z when the model was built) face the road; lots
  in water are skipped; `skip=` keeps crossroads and plazas free; every lot is levelled with foundations and
  cleared of trees.
- `paste … face=` turns the front towards a road, drops the model's own lawn layer and fills foundations
  under overhangs on uneven ground.
- `ruin` collapses top-heavy, breaks glass, cracks/moss-ages stone, hangs vines, adds cobwebs and moss, drops
  rubble, and removes floating fragments (doors and beds stay whole).
- Learned from the Zombiepolis/ZombieTopia city (`node scripts/analyze-world.js <world>`): asphalt-look cyan
  terracotta roads with yellow lines, smooth-stone-slab sidewalks, buildings median 11 high (90% < 31, max 81),
  flat slab roofs, quartz/brick/white-terracotta/stone-brick walls, glass panes and iron bars. Claude gets the
  rules with `view mode=guide topic=city` and `topic=ruins`; terrain rules with `topic=terrain`.

![riverlands](world_riverlands.jpg)

## Reading existing worlds
`file action=load path=<world folder or .mcworld>` describes a world; add `region=[x1,y1,z1,x2,y2,z2]` to import
an area as a model (study a building, reuse it as a template, or paste it elsewhere).
`npm run analyze -- <world>` prints a category map (roads, buildings, water, trees), building heights and the
block palettes a map uses.

## Recommended order
terrain shape → materials → roads → forests → rocks → ground cover → `deforest` building sites → `street`/`paste`
buildings → lawns (`cover`) → `view mode=check` → `file save`. Plants that end up floating, buried or on non-soil
are removed automatically after every world build.
Terrain brushes rebuild materials but keep painted columns. Trees and pasted buildings are voxel edits, so do big
terraforming first.

## Viewer
World models open in **Overview**: terrain is one textured column per map cell (with floating tree canopies and
water, downsampled for big worlds), and buildings and other structures are meshed block by block on top of it, so
houses look right at any distance. **Detail here** loads full blocks for a 96×96 area around the view
centre, and the editor tools work there too. `view mode=top` is the token-cheap ASCII map for Claude.

## Performance (measured)
| world | build | export | file |
|---|---|---|---|
| 384×384, 4 mountains, river, lake, ~15k trees, 2 houses | ~0.5 s | 2 s | 1.8 MB |
| 1024×1024 mountains, river, ~21k trees, cover | 1.6 s | 14 s | 12 MB |

## Bedrock format notes (checked on a 1.26.60 world)
- LevelDB, written as `CURRENT` + `MANIFEST-000002` + one `000003.log` (the game replays and compacts it).
- Chunk keys: `x:int32 z:int32 tag:byte [subchunk:int8]`. Tags written: 44 Version = **42**, 43 Data3D (512-byte
  heightmap relative to y=-64, then 24 biome storages: `0x01 + int32 id` for the first, `0xFF` = same as below),
  47 SubChunkPrefix v9 (one paletted storage, XZY order, y fastest, LE NBT palette with block version 18168865),
  54 FinalizedState = 2.
- level.dat = 8-byte header (storage version 10, length) + LE NBT. Built from `core/data/level_template.dat` (taken
  from one of your worlds) with name, spawn, seed, creative mode and a void flat generator set.
- Not written (game recreates or doesn't need them): MetaDataHash (63), BlendingData (64), ActorDigestVersion (65),
  entities and block entities.
