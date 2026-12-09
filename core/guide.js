// Compact building guide for the LLM (view mode=guide topic=...). Each topic is short on purpose:
// read `principles` once per build, other topics only when needed. Full human version: docs/STYLE_GUIDE.md
import { stylesText } from './styles.js';
import { WORLD_HELP } from './worldcmds.js';
import { CITY_HELP } from './citycmds.js';

export const GUIDE = {
  index: `guide topics: principles, plan, walls, roofs, windows, details, landscape, interior, styles, recipe, palette, buildings, loot, world, worldrecipe, terrain, climates, trees, paths, leveldesign, city, ruins
Read principles first. Use 'style NAME' + role aliases (F W U P B X R r K E G D T f L O A C V Fl).`,

  principles: `1 SHAPE first: no plain boxes. Use an L/T footprint or a wing, 2 roof heights, a porch or jetty.
2 PROPORTION: walls 4-5 tall per floor (ground floor 4-5, upper 4); roof as tall as or taller than the walls (pitch=2 for medieval/cottage/nordic); odd widths (7,9,11) give a 1-block ridge.
3 DEPTH: nothing flush. Posts/beams 1 proud (frame ... out), recessed windows, roof overhang 1 + 'under' braces, plinth 1 wider at the base (stairs), upper floor jettied 1 over the lower.
4 TEXTURE: every big surface is a mix() of 3-4 blocks of similar shade (styles do this). Put darker/mossier blocks low and near corners; lighter high and in the middle. Avoid stripes and single-block noise.
5 CONTRAST: base darker than walls, frame darker than infill, roof darkest (or a strong color). 2-3 wood types max.
6 FRAME: posts at corners and every 3-4 blocks, beams at floor levels and under the eaves.
7 DETAIL with small blocks: trapdoor shutters/sills, stair window heads, fence/wall posts, buttons, lanterns, flower boxes, chimneys.
8 LIFE: paths, bushes against walls, flowers (scatter), trees, barrels/crates, light sources.
9 ASYMMETRY: one chimney, one side porch, uneven windows; but keep each facade balanced.
10 CHECK: read the auto-check; fix floating/unsupported blocks; snapshot once at the end.`,

  plan: `Footprints that read well: rectangle 9x7 + wing 5x5 (L); 11x7 with porch; T with a cross gable.
Floors: ground y0 floor, walls y1..4 (or 5), upper floor slab/planks at y5, upper walls y6..9, roof from y10.
Jetty: upper floor 1 block wider than the ground floor on 1-2 sides, carried by stairs/logs under it.
Two roof heights: main ridge across the long side, the wing ridge 2-3 lower and perpendicular.
Leave 2-3 blocks around the house for plinth, bushes and paths.`,

  walls: `Ground floor: F plinth row at y1 (or y0..1), then W. Upper floor: U infill inside a P/B frame.
frame x1 y1 z1 x2 y2 z2 P every=3 beams=yA,yB out   -> posts every 3, beams at floor + eave levels, 1 proud.
Corners: P logs or X accent; a stair/wall block at the plinth top ('base trim') adds a shadow line.
Big flat wall? add a pillar every 3-5 blocks, a beam row, or a buttress (stairs/walls stacked outward).
Weathering: replace W mix(W-ish:7,mossy_*:3) only near the ground, corners and under windows.
Avoid: walls of one block, more than 3 wood types, symmetry broken randomly, plaster without a frame.`,

  roofs: `Default: roof X1 Z1 X2 Z2 Y R over=1 pitch=2 gable=U edge=E under   (steep, trimmed, braced eaves).
pitch=1 = 45 deg (cosy, small/low builds); pitch=2 = steep (medieval/nordic/cottage); desert/modern: flat + slab parapet.
Overhang 1 on all sides (over=1). 'edge' gives the gable rafters a contrasting stair (barge board).
Cross gable: a second, lower roof on the wing, ridge perpendicular, starting 1-2 below the main eave.
Dormer: tpl dormer on the slope. Chimney: SLIM - tpl chimney (2x1 against a gable/eave wall, h = top ends 1-3 above the roof edge it passes) or tpl chimney_roof (1x1 poking 3 out of the slope near the ridge). Never a 3x3 tower.
Even width -> two stairs meet at the top (fine) or add cap=K; odd width -> slab ridge automatically.
Roof interior: never let plain blocks show inside; use stairs/trapdoors as rafters if the attic is open.`,

  windows: `Recess glass 1 block into the wall where you can; frame with X or stairs.
Typical: tpl window_framed (log frame, trapdoor sill, stair head), tpl window_arched (stone), tpl window_small (box+shutters).
Shutters: open trapdoors either side (facing away from the wall). Sill: closed trapdoor or stair (half=top) below.
Spacing: 1-2 wide windows, 2-3 blocks apart, aligned between floors. Upper floors: smaller windows.
Door: recessed 1 or with a porch/awning; steps (stairs) if the floor is raised; lanterns either side.`,

  details: `Cheap high-impact details (small blocks): trapdoors (shutters, sills, flower box sides, table tops),
stairs (window heads, eave braces, benches, plinth trim), fences (railings, supports, lamp posts),
walls (pillar caps, chimneys), buttons (rivets on doors/beams), lanterns (hang under eaves on chains),
slabs (thin ledges), flower pots, barrels/composters/hay (clutter by doors), vines on old stone.
Rule: every detail should have a reason (support, light, drainage, storage) - don't sprinkle randomly.
Chimney smoke: campfire inside the chimney (tpl chimney). Hidden light: lantern under trapdoor/leaves.`,

  landscape: `Ground: grass with a mix() path (A) leading to every door; widen at the door.
Bushes: V leaves clusters (1-3 blocks) against the plinth, between windows, at corners.
Flowers/grass: scatter X1 1 Z1 X2 Z2 Fl pct=25 (only lands on soil). Tall flowers/grass near walls.
Trees: tpl tree_oak / tree_spruce 4-8 blocks from the house, not in front of the door.
Extras: well, lamp posts along paths (every 6-8), fence segments, garden (farmland+crops with water nearby), cart, stacked logs.
Edges: blend the plot into terrain with coarse dirt/moss/grass variation, not a hard square.`,

  interior: `Floor O; ceiling beams B every 3 blocks; at least one light per room (lantern on chain, campfire).
Furniture via templates: bed_nook, kitchen, table_chairs, bookshelf_wall. Rugs = carpets in front of beds/tables.
Keep a 1-block walkway from the door; put storage (barrels, chests) along walls; flower pots on sills.`,

  worldrecipe: `World recipe (natural look):
1 world NAME size=512 seed=7 preset=hills (mountains/islands/valley/plains/flat)
2 shape: terrain mountain X Z 60 70 ; terrain lake X Z 18 ; terrain river x,z x,z x,z w=5 ; terrain smooth X Z R ; terrain erode X1 Z1 X2 Z2
3 materials: terrain auto (height/slope rules) ; terrain paint X Z R podzol on=grass_block edge=0.6 ; terrain path x,z x,z mix(grass_path:3,coarse_dirt:1) w=3
4 vegetation by zone: forest (oak:3,birch:1 lowlands; spruce:3,pine:1 maxslope=3 minh=90 highlands; cherry/dark_oak patches), cover mix(short_grass:8,poppy:1,dandelion:1) pct=35, rocks on slopes
4b paths: trail x,z x,z w=3 (natural A* trails, style=auto follows climates) ; climates: world ... climate=desert or terrain climate badlands X Z R
5 settlements: road x,z x,z w=5 lamps=16 first; then street x1,z1 x2,z2 houseA,houseB (fronts face the road, spaced, levelled) or paste MODEL X Z face=s pad ; village houses should be built without their own lawn/trees (paste drops the model's ground layer anyway)
6 view mode=top (ASCII map) to check ; snapshot ; file save -> output/NAME.mcworld
Tips: order = terrain -> paint/paths -> forests -> rocks -> cover -> paste; big shapes first, details last (terrain ops rebuild materials but keep painted columns); trees/paste are voxel edits, place them after terraforming.`,

  terrain: `Terrain that looks natural (WorldPainter-style workflow):
- Order: big landforms -> rivers/lakes -> materials -> roads/paths -> vegetation -> details. Rivers and paths before trees so trees avoid them.
- Mountains come in ranges/groups of different heights, not single cones: several terrain mountain calls overlapping, then terrain erode over the range. Bare stone on steep faces, snow only on the highest peaks.
- Rivers start in the mountains, run downhill to a lake or the sea, widen downstream (w=3 -> 6), meander (never straight), sandy/gravel beds.
- Coasts: 3-6 block sand beaches, gentle underwater slope, gravel/clay patches; islands need a ring of shallow water.
- Zones by height and moisture: lowland oak/birch meadows, darker woods near water, spruce/pine highlands, bare peaks; let forests overlap 20-40 blocks at borders (biomes are stored per 4x4x4 cells, borders are soft anyway).
- Break up surfaces: podzol under spruce, moss patches, coarse dirt on slopes, rock clusters, flower meadows, tall grass near water.
- Scale (1 block = 1 m): hills 10-30 high, mountains 60-120 above sea on 512+ maps; keep gentle flat areas (slope <= 2) near water for settlements.
- Settlements: near water, on gentle ground, roads follow contours; on slopes use paste ... pad (levels + foundations) instead of floating houses.`,

  cityrules: `City rules (from studying a real Bedrock city map + city-building guides):
- Plan first: districts (downtown, residential, market, harbour, industrial) and a road hierarchy: avenue w=7-9 + sidewalks 2-3, street w=5, alley w=3; grid blocks 32-48 wide. Start with one district.
- Roads: asphalt (gray concrete / cyan terracotta mix) with a dashed yellow centre line, sidewalks raised half a block (slabs) with curbs, street lamps every 12-16 alternating sides, crosswalks at intersections.
- Buildings face the street, set back 1-3 from the sidewalk. Heights vary a lot: the studied map has median 11 blocks, 90% below 31, landmarks up to 80. Flat roofs with parapets and rooftop units; floors every 4 blocks; window bays separated by piers; shop ground floors with big windows/awnings.
- Materials seen in the studied map: quartz, bricks, white terracotta, stone bricks (cracked/chiseled), light gray concrete, glass panes, iron bars; interiors in wool/carpet.
- Each district gets its own palette (downtown concrete/quartz towers, brick residential, market with striped wool awnings) and one landmark (radio tower, hospital, ship, crash site).
- Street life: cars/buses (tpl car, car_wreck, bus), benches, trees in sidewalk pits, bus stops, barricades; parks and plazas break the grid.`,

  ruins: `Ruins / post-apocalyptic (keep it restrained - don't go over the top):
- Build (and furnish) the building first, then decay it: ruin x1 y1 z1 x2 y2 z2 pct=20-35 (top-heavy collapse, broken windows, cracked/mossy blocks, vines outside, cobwebs inside, rubble piles under holes, moss carpets).
- Overgrowth where rain reaches: moss and grass on exposed floors, vines down facades, trees growing in streets and courtyards (forest with low density after road ... decay=30-50).
- Roads: decay=30-50 gives cracks with grass; scatter car_wreck and bus (some crashed into each other or into buildings), barricades of fences/iron bars, dead bushes.
- Landmarks sell the story: crashed plane, stranded ship, collapsed tower, flooded street (water over road), hospital, radio tower.
- Lighting: few working lights (soul lanterns, redstone lamps off), dark interiors; mob-proof only the starting shelter.`,

  climates: `Climates = material rules per column (world ... climate=NAME, or terrain climate NAME X Z R [edge=0.35] to paint a region):
- temperate: grass, coarse dirt/stone on slopes, snow above the snow line. desert: sand flats, sandstone on slopes (presets desert = wind-aligned dunes).
- badlands: red sand tops, striped terracotta strata in every cliff (orange/yellow/brown/red/white/light gray bands, wavy), grass on high tops. Use terrain mesa X Z R H for flat-topped buttes (2 tiers), preset badlands = terraced, canyon = carved gorge.
- snowy: snow ground, stone on steep faces, water freezes to ice. swamp: grass + mud + clay, shallow water (preset swamp sits at sea level; add cover waterlily onwater).
- jungle: grass with podzol and moss patches. savanna: grass + coarse dirt (acacia trees).
- Presets: plains hills mountains islands valley flat desert badlands canyon swamp tundra jungle archipelago.
- Real biomes blend: give each region its own climate with a ragged edge (edge=0.4), overlap forests 20-40 blocks at borders, put the coldest climate on the highest ground.`,

  trees: `Tree types (tree TYPE X Z | forest X1 Z1 X2 Z2 a:3,b:1 ...): oak birch spruce pine dark_oak big_oak jungle acacia cherry dead bush
mega_spruce fir tall_birch willow swamp_oak palm mangrove pale_oak mushroom_red mushroom_brown azalea.
- Match trees to climate: temperate oak:4,birch:2,big_oak:1,bush:1 (spacing 8-9, density 0.4 = open woods); dark forest dark_oak:3,big_oak:2 spacing 6 density 0.85 on=grass_block,podzol;
  snowy spruce:3,fir:2,mega_spruce:1,pine:2 on=snow,grass_block maxslope=3; swamp swamp_oak:3,willow:2,mangrove:1 on=grass_block,mud,moss_block;
  badlands/savanna acacia:1,dead:3 spacing 18 density 0.35; beaches palm; spawn/meadows birch, tall_birch, cherry groves; mushroom_* in dark forests.
- Always pass on= so trees do not spill into other climates (the default list includes snow and coarse_dirt).
- Good trees (from builder guides): airy canopies with gaps, 2-3 leaf types or flowering leaves for colour, roots/branches on big trees, never lollipops; vary size in one forest.`,

  paths: `Natural paths: trail x,z x,z.. [w=3] [style=auto|forest|dirt|gravel|cobble|sand|snow|badlands|swamp] [lights=N]
- trail routes with A* around steep slopes, water, trunks and buildings, meanders (no straight run > 7 blocks), ragged edges, plank boardwalks over water, light grading.
- style=auto picks the palette from the climate under each column, so a trail turns from grass_path/coarse dirt to sandstone, red sand, gravel/snow or mud bricks as it crosses regions.
- Palettes mix 3-4 blocks: grass_path:5,coarse_dirt:3,dirt_with_roots:1,podzol:1 (forest); gravel/andesite/cobble (mountain); mossy cobble + gravel (old road).
- Width: main trail 3, side trail 2, village roads 5 (road ... style=cobble). Light only the first/safe trail (lights=12-16); wild trails stay dark.
- Paths lead somewhere: every trail ends at a landmark or loot; widen at doors and junctions; avoid crossing farmland.`,

  palette: `Block variation (gradients, texture mixes):
- Never one flat block on big surfaces: mix 3-4 blocks of similar colour/value, e.g. stone_bricks:5,cracked_stone_bricks:1,mossy_stone_bricks:1,andesite:2.
- Value gradient: darkest at the bottom (cobble/deepslate plinth), lighter walls, darkest roof. Moss/cracks near the ground and in shade, clean blocks higher up.
- Good families: stone (stone, andesite, cobble, stone bricks, tuff), wood (spruce/dark oak planks + stripped logs), plaster (calcite, diorite, white terracotta), earth (dirt, coarse dirt, rooted dirt, podzol, mud), sand (sand, sandstone, smooth/cut sandstone), red (terracotta, red sand, granite, red sandstone), snow (snow, powder snow, packed ice, calcite).
- Contrast with texture, not colour: logs vs planks, bricks vs smooth; trim with stairs/slabs/walls/fences/trapdoors for depth.
- Terrain: podzol/coarse dirt under trees, gravel and andesite scree on mountains, moss in swamps, clay/sand at water.`,

  buildings: `Building types (templates, all authored facing south, origin SW corner, floor y=0; place in worlds with new M; tpl NAME 0 0 0; then paste M X Z face=.. pad):
- tavern 15x12: the village hub, 2 floors, jetty, bar + barrels, beds, loot. chapel 9x19: tallest, bell tower + spire, pews, altar. blacksmith 11x9: open forge with lava hearth, anvil, chimney, weaponsmith loot.
- watchtower 7x7x19: landmark / spawn / outpost (params change materials: mangrove for swamps, terracotta for badlands). windmill: round stone mill with sails, on open ground. barn 9x13: farm. market_stall 5x5 (cloth= colours). dock 5x12: pier on piles at water level+1.
- Village layout: tavern on the plaza, chapel closing a street (sightline), smithy near the entrance/bridge, houses along the main street facing it, farm + barn + windmill at the edge, dock at the water. Plaza kept free (street ... skip=a-b).
- Size and role: the important building is the biggest and on the best spot; houses vary in style and size; leave gaps of 3-5 between buildings.`,

  loot: `Loot in chests/barrels: place the container, then
loot X Y Z table=NAME | loot X Y Z items=bread:6,iron_ingot:3 | loot x1 y1 z1 x2 y2 z2 table=NAME (all containers in a box).
- Tables (vanilla, filled when a player opens it): dungeon, mineshaft, treasure (buried), pyramid, temple (jungle), outpost, portal, bonus (spawn), village/... (blacksmith, toolsmith, armorer, house, church, fisher, butcher, farm), stronghold_library, end_city_treasure, ...
- items= puts fixed stacks (good for quest items). Templates keep their loot when placed with tpl or paste (block entities travel with the blocks).
- Progression: the further and harder the place, the better the table: bonus at spawn -> village house/farm -> dungeon (forest ruin) -> temple (swamp) -> outpost (raider camp) -> treasure (final summit).`,

  leveldesign: `Game level design for maps (from level-design guides, applied in examples/embervale):
- Critical path: spawn -> hub -> 3-5 points of interest of rising difficulty -> final goal. Each POI has its own climate, landmark and loot tier.
- Landmarks + sightlines: the goal is the tallest thing (a summit, tower) visible from spawn; spawn sits on a hill overlooking the hub (vantage point); a chapel/tower closes long streets.
- Signposting: lit trail from spawn to the hub, lanterns at trailheads, paths always end at something; darker, wilder trails = more danger.
- Pacing: open safe areas (village, meadows) alternate with dense ones (dark forest, swamp, canyon); give rest spots (camp, dock, tavern) between.
- Reward exploration: hidden chests off the trail, loot in towers' tops, ruins that tell a story (collapsed chapel in the woods).
- Build order for a map: landforms -> climates -> water -> ground paint -> vegetation -> hub -> POIs -> trails -> check -> file save.`,

  recipe: `Fast recipe for a good small house (about 6 build calls):
1 style cottage ; ground pad G + path A
2 shell: F plinth y0-1, W ground walls y1-4, U upper walls y5-8 (jetty 1 out on the front), clear inside
3 frame on each floor (frame ... out), floor slab between floors
4 roof ... pitch=2 over=1 gable=U edge=E under ; wing/cross gable lower ; tpl chimney
5 tpl window_framed / window_small on each facade, tpl door_arched, tpl dormer on the roof
6 interior templates ; scatter flowers, V bushes, tree, lamp posts ; view check ; snapshot`,
};

export function guideText(topic = 'index') {
  const t = String(topic || 'index').toLowerCase();
  if (t === 'world') return WORLD_HELP;
  if (t === 'city') return CITY_HELP + '\n\n' + GUIDE.cityrules;
  if (t === 'styles') return 'styles (use: style NAME):\n' + stylesText();
  if (t === 'all') return Object.entries(GUIDE).filter(([k]) => k !== 'index').map(([k, v]) => `## ${k}\n${v}`).join('\n\n');
  return GUIDE[t] || `unknown topic. ${GUIDE.index}`;
}
