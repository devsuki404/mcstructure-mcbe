// Style palettes. Every style fills the same ROLE aliases, so one script can be re-skinned with `style NAME`.
// Palettes follow common builder advice: 3+ blocks per surface ordered by shade, a darker/rougher base,
// a lighter wall, a contrasting frame/trim wood and a darker roof.
export const ROLES = {
  F: 'foundation / plinth (mix, darkest stone)',
  W: 'main wall (mix)',
  U: 'upper wall / plaster infill between timber (mix, lightest)',
  P: 'post / pillar log (vertical)',
  B: 'beam log (add [axis=x|z] or use frame)',
  X: 'accent / trim block (window frames, corners)',
  R: 'roof stairs',
  r: 'roof slab',
  K: 'roof body block (under steep roofs, ridges)',
  E: 'roof edge stairs (gable trim, contrasting)',
  G: 'window glass (pane)',
  D: 'door',
  T: 'trapdoor (shutters, sills, flower boxes)',
  f: 'fence (railings, posts, supports)',
  L: 'light',
  O: 'floor',
  A: 'path / ground texture (mix)',
  C: 'chimney (mix)',
  V: 'leaves for bushes/hedges',
  Fl: 'flowers for scatter (mix)',
};

export const STYLES = {
  medieval: {
    desc: 'stone base + light plaster upper walls in a dark-oak timber frame, dark slate roof',
    pal: {
      F: 'mix(cobblestone:5,stone:2,andesite:2,mossy_cobblestone:1)',
      W: 'mix(stone_bricks:6,cracked_stone_bricks:2,mossy_stone_bricks:1,andesite:1)',
      U: 'mix(calcite:6,diorite:2,white_terracotta:1)',
      P: 'dark_oak_log', B: 'dark_oak_log', X: 'stripped_dark_oak_log',
      R: 'deepslate_tile_stairs', r: 'deepslate_tile_slab', K: 'deepslate_tiles', E: 'dark_oak_stairs',
      G: 'glass_pane', D: 'dark_oak_door', T: 'spruce_trapdoor', f: 'dark_oak_fence', L: 'lantern',
      O: 'spruce_planks', A: 'mix(grass_path:5,coarse_dirt:2,gravel:1,cobblestone:1)',
      C: 'mix(stone_bricks:3,cobblestone:2,cracked_stone_bricks:1)', V: 'oak_leaves',
      Fl: 'mix(short_grass:8,poppy:1,dandelion:1,oxeye_daisy:1,cornflower:1)',
    },
  },
  cottage: {
    desc: 'mossy cobble plinth, cream plaster in a spruce frame, steep dark-oak roof, lots of plants',
    pal: {
      F: 'mix(cobblestone:5,mossy_cobblestone:3,stone:2)',
      W: 'mix(stone_bricks:4,cobblestone:3,mossy_cobblestone:2,andesite:1)',
      U: 'mix(birch_planks:5,stripped_birch_wood:3)',
      P: 'spruce_log', B: 'spruce_log', X: 'stripped_spruce_log',
      R: 'dark_oak_stairs', r: 'dark_oak_slab', K: 'dark_oak_planks', E: 'spruce_stairs',
      G: 'glass_pane', D: 'spruce_door', T: 'spruce_trapdoor', f: 'spruce_fence', L: 'lantern',
      O: 'oak_planks', A: 'mix(grass_path:6,coarse_dirt:2,mossy_cobblestone:1)',
      C: 'mix(bricks:4,stone_bricks:1)', V: 'azalea_leaves',
      Fl: 'mix(short_grass:6,fern:2,poppy:1,dandelion:1,allium:1,azure_bluet:1,oxeye_daisy:1)',
    },
  },
  nordic: {
    desc: 'heavy stone plinth, spruce plank walls and log posts, dark-oak roof with spruce trim, steep',
    pal: {
      F: 'mix(cobblestone:4,stone:3,mossy_cobblestone:2,andesite:1)',
      W: 'mix(spruce_planks:5,stripped_spruce_wood:2)',
      U: 'mix(spruce_planks:4,stripped_spruce_wood:2,spruce_wood:1)',
      P: 'spruce_log', B: 'stripped_spruce_log', X: 'stripped_spruce_log',
      R: 'dark_oak_stairs', r: 'dark_oak_slab', K: 'dark_oak_planks', E: 'spruce_stairs',
      G: 'glass_pane', D: 'spruce_door', T: 'spruce_trapdoor', f: 'spruce_fence', L: 'lantern',
      O: 'spruce_planks', A: 'mix(coarse_dirt:3,grass_path:3,gravel:2,podzol:1)',
      C: 'mix(cobblestone:3,stone:2)', V: 'spruce_leaves',
      Fl: 'mix(short_grass:6,fern:4,sweet_berry_bush:1)',
    },
  },
  japanese: {
    desc: 'stone plinth, white plaster in dark wood frames, deepslate tile roof, bamboo & cherry',
    pal: {
      F: 'mix(stone:3,andesite:3,cobblestone:2,polished_andesite:1)',
      W: 'mix(dark_oak_planks:4,stripped_dark_oak_wood:2)',
      U: 'mix(calcite:4,smooth_quartz:1)',
      P: 'stripped_dark_oak_log', B: 'stripped_dark_oak_log', X: 'dark_oak_log',
      R: 'deepslate_tile_stairs', r: 'deepslate_tile_slab', K: 'deepslate_tiles', E: 'dark_oak_stairs',
      G: 'white_stained_glass_pane', D: 'bamboo_door', T: 'bamboo_trapdoor', f: 'bamboo_fence', L: 'lantern',
      O: 'bamboo_planks', A: 'mix(gravel:4,andesite:1,stone:1)',
      C: 'stone_bricks', V: 'cherry_leaves',
      Fl: 'mix(short_grass:4,fern:3,pink_petals:2)',
    },
  },
  desert: {
    desc: 'sandstone walls with cut/chiseled trim, flat roofs with parapets, acacia accents',
    pal: {
      F: 'mix(sandstone:4,smooth_sandstone:3,cut_sandstone:1)',
      W: 'mix(sandstone:4,smooth_sandstone:3,cut_sandstone:2)',
      U: 'mix(smooth_sandstone:4,sandstone:2)',
      P: 'stripped_acacia_log', B: 'stripped_acacia_log', X: 'chiseled_sandstone',
      R: 'smooth_sandstone_stairs', r: 'smooth_sandstone_slab', K: 'smooth_sandstone', E: 'sandstone_stairs',
      G: 'glass_pane', D: 'acacia_door', T: 'acacia_trapdoor', f: 'acacia_fence', L: 'lantern',
      O: 'cut_sandstone', A: 'mix(smooth_sandstone:2,sandstone:2,sand:1)',
      C: 'sandstone', V: 'acacia_leaves',
      Fl: 'mix(deadbush:3,short_dry_grass:2)',
    },
  },
  elven: {
    desc: 'mossy stone base, pale walls, birch frame, teal prismarine roof, flowering leaves',
    pal: {
      F: 'mix(mossy_stone_bricks:4,stone_bricks:3,mossy_cobblestone:2)',
      W: 'mix(calcite:4,diorite:2,polished_diorite:2)',
      U: 'mix(birch_planks:4,stripped_birch_wood:2)',
      P: 'birch_log', B: 'stripped_birch_log', X: 'stripped_birch_log',
      R: 'dark_prismarine_stairs', r: 'dark_prismarine_slab', K: 'dark_prismarine', E: 'birch_stairs',
      G: 'glass_pane', D: 'birch_door', T: 'birch_trapdoor', f: 'birch_fence', L: 'lantern',
      O: 'birch_planks', A: 'mix(grass_path:4,moss_block:2,mossy_cobblestone:1)',
      C: 'mossy_stone_bricks', V: 'azalea_leaves_flowered',
      Fl: 'mix(short_grass:4,allium:1,azure_bluet:1,lily_of_the_valley:1,blue_orchid:1)',
    },
  },
  dark: {
    desc: 'dark fantasy: blackstone/deepslate walls, dark oak, soul lanterns (keep some contrast!)',
    pal: {
      F: 'mix(blackstone:3,polished_blackstone_bricks:3,cracked_polished_blackstone_bricks:2,cobbled_deepslate:2)',
      W: 'mix(deepslate_bricks:4,cracked_deepslate_bricks:2,cobbled_deepslate:2,deepslate_tiles:1)',
      U: 'mix(dark_oak_planks:3,stripped_dark_oak_wood:1)',
      P: 'dark_oak_log', B: 'stripped_dark_oak_log', X: 'polished_blackstone',
      R: 'deepslate_tile_stairs', r: 'deepslate_tile_slab', K: 'deepslate_tiles', E: 'polished_blackstone_stairs',
      G: 'gray_stained_glass_pane', D: 'dark_oak_door', T: 'dark_oak_trapdoor', f: 'dark_oak_fence', L: 'soul_lantern',
      O: 'dark_oak_planks', A: 'mix(cobbled_deepslate:3,gravel:2,coarse_dirt:2)',
      C: 'deepslate_bricks', V: 'spruce_leaves',
      Fl: 'mix(short_grass:4,fern:3,wither_rose:1)',
    },
  },
  modern: {
    desc: 'white/grey concrete boxes, dark trim, big glass, flat roofs, minimal overhang',
    pal: {
      F: 'smooth_stone', W: 'white_concrete', U: 'light_gray_concrete',
      P: 'black_concrete', B: 'black_concrete', X: 'gray_concrete',
      R: 'smooth_quartz_stairs', r: 'smooth_stone_slab', K: 'smooth_stone', E: 'polished_deepslate_stairs',
      G: 'light_gray_stained_glass_pane', D: 'dark_oak_door', T: 'iron_trapdoor', f: 'dark_oak_fence', L: 'pearlescent_froglight',
      O: 'birch_planks', A: 'polished_andesite',
      C: 'smooth_stone', V: 'oak_leaves',
      Fl: 'mix(short_grass:5,fern:2)',
    },
  },
};

export function stylesText() {
  return Object.entries(STYLES).map(([k, v]) => `${k}: ${v.desc}`).join('\n') +
    '\nroles: ' + Object.entries(ROLES).map(([k, v]) => `${k}=${v}`).join('; ');
}
