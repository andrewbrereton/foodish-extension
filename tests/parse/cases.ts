import type { UnparsedReason } from '@/src/parse';

// Table of ingredient lists in the style of Australian supermarket labels, with
// the expected parse. Written for these tests (not copied from packs): they
// reproduce the forms labels use, not any one product's text.
//
// Each field that is present is compared exactly; absent fields are not checked.
//   top         texts of the top-level tokens, in order
//   additives   every additive in the tree, in order, as "ins:declaredAs"
//   entries     INS numbers that resolved to an additives.yaml entry
//   classes     every classLabel in the tree, in order
//   markers     accepted NOVA marker ids in the tree, in order, de-duplicated
//   proposed    proposed marker ids, in order, de-duplicated
//   percents    token text → percent (first token with that text)
//   children    token text → its child texts (first token with that text)
//   unresolved  additive-like texts with no additives.yaml entry, in order
//   fortificants texts of tokens marked as fortificants (data/fortificants.yaml), in order
//   notes       leading preambles removed, then sentences after an allergen statement
//
// `entries`, `unresolved` and any ":name" additive depend on what is in
// data/additives.yaml, so they change as entries are added. Cases about
// parsing structure should leave `entries` and `unresolved` out and assert
// `top`, `children` and the INS codes in `additives` instead.

export interface ParseCase {
  label: string;
  input: string | null;
  reason?: UnparsedReason;
  top?: string[];
  additives?: string[];
  entries?: string[];
  classes?: string[];
  markers?: string[];
  proposed?: string[];
  percents?: Record<string, number>;
  children?: Record<string, string[]>;
  contains?: string[];
  mayContain?: string[];
  unresolved?: string[];
  notes?: string[];
  fortificants?: string[];
}

export const cases: ParseCase[] = [
  {
    label: 'Snack HQ protein bar',
    input:
      'Fruit (40%) (Dates, Raspberry Pieces), Soy Protein Isolate, Almonds (10%), Hydrolysed Collagen, Chicory Root Fibre, Natural Flavour, Emulsifiers (Soy Lecithin), Acidity Regulator (Malic Acid)',
    top: [
      'Fruit',
      'Soy Protein Isolate',
      'Almonds',
      'Hydrolysed Collagen',
      'Chicory Root Fibre',
      'Natural Flavour',
      'Emulsifiers',
      'Acidity Regulator',
    ],
    percents: { Fruit: 40, Almonds: 10 },
    children: { Fruit: ['Dates', 'Raspberry Pieces'], Emulsifiers: ['Soy Lecithin'] },
    additives: ['322:name', '296:name'],
    entries: ['322', '296'],
    classes: ['emulsifier', 'acidity regulator'],
    markers: ['protein_isolate', 'hydrolysed_protein', 'isolated_fibre', 'flavour', 'emulsifier'],
    proposed: ['acidity_regulator'],
    unresolved: [],
    contains: [],
    mayContain: [],
  },
  {
    label: 'single fresh ingredient',
    input: 'Bananas',
    top: ['Bananas'],
    additives: [],
    markers: [],
    unresolved: [],
  },
  {
    label: 'plain rolled oats with a trailing full stop',
    input: 'Wholegrain Rolled Oats (100%).',
    top: ['Wholegrain Rolled Oats'],
    percents: { 'Wholegrain Rolled Oats': 100 },
    additives: [],
  },
  {
    label: 'leading "Ingredients:" heading',
    input: 'Ingredients: Tomatoes (98%), Salt, Food Acid (Citric Acid).',
    top: ['Tomatoes', 'Salt', 'Food Acid'],
    percents: { Tomatoes: 98 },
    classes: ['food acid'],
    markers: ['salt'],
    proposed: ['acidity_regulator'],
    unresolved: ['Food Acid (Citric Acid)'],
  },
  {
    label: 'class + number: colour (102)',
    input: 'Sugar, Gelatine, Food Acid (330), Flavour, colour (102).',
    top: ['Sugar', 'Gelatine', 'Food Acid', 'Flavour', 'colour'],
    additives: ['330:number', '102:number'],
    entries: ['102'],
    classes: ['food acid', 'colour'],
    markers: ['sugar', 'flavour', 'colour'],
    proposed: ['acidity_regulator'],
    unresolved: ['Food Acid (330)'],
  },
  {
    label: 'trailing full stop straight after a number (#10 review)',
    input: 'Water, Sugar, Colour (102).',
    additives: ['102:number'],
    unresolved: [],
  },
  {
    label: 'class with several numbers',
    input: 'Wheat Flour, Water, Vegetable Oil, Emulsifiers (471, 472e), Salt, Yeast.',
    children: { Emulsifiers: ['471', '472e'] },
    additives: ['471:number', '472e:number'],
    classes: ['emulsifier'],
    markers: ['vegetable_oil', 'emulsifier', 'salt'],
  },
  {
    label: 'bare E-number',
    input: 'Sugar, Corn Syrup, E322, E171, Flavour',
    top: ['Sugar', 'Corn Syrup', 'E322', 'E171', 'Flavour'],
    additives: ['322:number', '171:number'],
    entries: ['322', '171'],
    markers: ['sugar', 'emulsifier', 'colour', 'flavour'],
    proposed: ['glucose_syrup'],
    unresolved: [],
  },
  {
    label: 'INS sub-number 322(i)',
    input: 'Cocoa Butter, Sugar, Milk Solids, Emulsifier (322(i)), Flavour.',
    children: { Emulsifier: ['322(i)'] },
    additives: ['322(i):number'],
    classes: ['emulsifier'],
  },
  {
    label: 'bare sub-number at top level',
    input: 'Vegetable Oil, Water, 322(i), Salt',
    top: ['Vegetable Oil', 'Water', '322(i)', 'Salt'],
    additives: ['322(i):number'],
  },
  {
    label: 'thickener with source note',
    input: 'Water, Tomato Paste (20%), Sugar, Thickener (1442 from maize), Salt, Spices.',
    percents: { 'Tomato Paste': 20 },
    additives: ['1442:number'],
    classes: ['thickener'],
    markers: ['sugar', 'thickener', 'salt'],
  },
  {
    label: 'antioxidant (307b from soy)',
    input: 'Canola Oil, Water, Salt, Milk Solids, Emulsifier (471), Antioxidant (307b from soy).',
    additives: ['471:number', '307b:number'],
    classes: ['emulsifier', 'antioxidant'],
    markers: ['vegetable_oil', 'salt', 'emulsifier', 'antioxidant'],
  },
  {
    label: 'natural flavour and plain flavours',
    input: 'Sugar, Water, Natural Flavour, Flavours, Preservative (211)',
    markers: ['sugar', 'flavour', 'preservative'],
    additives: ['211:number'],
  },
  {
    label: 'vegetable oil (palm)',
    input: 'Potatoes, Vegetable Oil (Palm), Salt.',
    children: { 'Vegetable Oil': ['Palm'] },
    markers: ['vegetable_oil', 'salt'],
    additives: [],
    unresolved: [],
  },
  {
    label: 'Contains: and May contain: statements',
    input:
      'Wheat Flour, Sugar, Butter (12%), Eggs, Salt. Contains: Wheat, Milk, Egg. May contain: Tree Nuts, Peanuts, Sesame.',
    top: ['Wheat Flour', 'Sugar', 'Butter', 'Eggs', 'Salt'],
    percents: { Butter: 12 },
    contains: ['Wheat', 'Milk', 'Egg'],
    mayContain: ['Tree Nuts', 'Peanuts', 'Sesame'],
  },
  {
    label: 'upper-case label',
    input:
      'INGREDIENTS: WHEAT FLOUR, SUGAR, VEGETABLE OIL, COCOA (4%), EMULSIFIER (SOY LECITHIN), RAISING AGENT (500), SALT. CONTAINS WHEAT, SOY.',
    top: ['WHEAT FLOUR', 'SUGAR', 'VEGETABLE OIL', 'COCOA', 'EMULSIFIER', 'RAISING AGENT', 'SALT'],
    percents: { COCOA: 4 },
    additives: ['322:name', '500:number'],
    classes: ['emulsifier', 'raising agent'],
    markers: ['sugar', 'vegetable_oil', 'emulsifier', 'salt'],
    unresolved: ['RAISING AGENT (500)'],
    contains: ['WHEAT', 'SOY'],
  },
  {
    label: 'name declared with its number: Malic Acid (296)',
    input: 'Water, Sugar, Malic Acid (296), Flavour',
    additives: ['296:both'],
    entries: ['296'],
    unresolved: [],
  },
  {
    label: 'class + name + number',
    input: 'Water, Thickener (Cellulose Gum (466)), Sweetener (Sucralose)',
    children: { Thickener: ['Cellulose Gum'], Sweetener: ['Sucralose'] },
    additives: ['466:both'],
    entries: ['466'],
    markers: ['thickener', 'sweetener'],
    unresolved: ['Sweetener (Sucralose)'],
  },
  {
    label: 'class + name + number written inline',
    input: 'Milk, Sugar, Vegetable Gum (Carboxymethylcellulose 466)',
    additives: ['466:both'],
    entries: ['466'],
    classes: ['vegetable gum'],
  },
  {
    label: 'name only, resolved through an alias',
    input:
      'Sugar, Gum Base, Thickener (Cellulose Gum), Glazing Agent (903), Colour (Titanium Dioxide)',
    additives: ['466:name', '903:number', '171:name'],
    entries: ['466', '171'],
    classes: ['thickener', 'glazing agent', 'colour'],
    markers: ['sugar', 'thickener', 'glazing_agent', 'colour'],
    unresolved: ['Glazing Agent (903)'],
  },
  {
    label: 'titanium dioxide declared with its number',
    input: 'Sugar, Corn Starch, Titanium Dioxide (171), Carnauba Wax',
    additives: ['171:both'],
    markers: ['sugar', 'starch', 'colour', 'glazing_agent'],
  },
  {
    label: 'nested compound with square brackets',
    input:
      'Potatoes, Vegetable Oil, Seasoning [Salt, Sugar, Maltodextrin, Flavour Enhancers (621, 635), Onion Powder, Spices].',
    children: {
      Seasoning: ['Salt', 'Sugar', 'Maltodextrin', 'Flavour Enhancers', 'Onion Powder', 'Spices'],
      'Flavour Enhancers': ['621', '635'],
    },
    additives: ['621:number', '635:number'],
    classes: ['flavour enhancer'],
    markers: ['vegetable_oil', 'salt', 'sugar', 'maltodextrin', 'flavour_enhancer'],
  },
  {
    label: 'curly brackets',
    input: 'Chicken (60%), Breadcrumbs {Wheat Flour, Yeast, Salt}, Water.',
    children: { Breadcrumbs: ['Wheat Flour', 'Yeast', 'Salt'] },
    percents: { Chicken: 60 },
  },
  {
    label: 'three levels of nesting',
    input:
      'Milk Chocolate (35%) (Sugar, Cocoa Butter, Milk Solids, Cocoa Mass, Emulsifiers (Soy Lecithin, 476), Flavour), Wheat Flour, Sugar, Vegetable Oil.',
    top: ['Milk Chocolate', 'Wheat Flour', 'Sugar', 'Vegetable Oil'],
    percents: { 'Milk Chocolate': 35 },
    children: { Emulsifiers: ['Soy Lecithin', '476'] },
    additives: ['322:name', '476:number'],
  },
  {
    label: 'percentage after the name without brackets',
    input: 'Almonds 25%, Dates, Cashews 12.5%, Coconut',
    top: ['Almonds', 'Dates', 'Cashews', 'Coconut'],
    percents: { Almonds: 25, Cashews: 12.5 },
  },
  {
    label: 'percentage both before and after the sub-ingredients',
    input: 'Strawberry Filling (Sugar, Strawberries, Gelling Agent (440)) (18%), Flour',
    percents: { 'Strawberry Filling': 18 },
    children: { 'Strawberry Filling': ['Sugar', 'Strawberries', 'Gelling Agent'] },
    additives: ['440:number'],
    markers: ['sugar', 'gelling_agent'],
  },
  {
    label: '"and" joining two additive classes',
    input: 'Wheat Flour, Sugar, Salt and Raising Agents (500, 503)',
    top: ['Wheat Flour', 'Sugar', 'Salt', 'Raising Agents'],
    additives: ['500:number', '503:number'],
  },
  {
    label: '"&" between numbers in a class',
    input: 'Milk, Cream, Stabilisers (407 & 412), Emulsifier (471 and 433)',
    additives: ['407:number', '412:number', '471:number', '433:number'],
    classes: ['stabiliser', 'emulsifier'],
  },
  {
    label: '"and" inside an ordinary name stays whole',
    input: 'Rice, Herbs and Spices, Salt & Vinegar Seasoning, Mono- and Diglycerides',
    top: ['Rice', 'Herbs and Spices', 'Salt & Vinegar Seasoning', 'Mono- and Diglycerides'],
    markers: ['emulsifier'],
  },
  {
    label: 'class name followed by a number without brackets',
    input: 'Water, Sugar, Colour 150d, Acid: 330',
    top: ['Water', 'Sugar', 'Colour 150d', 'Acid: 330'],
    additives: ['150d:number', '330:number'],
    classes: ['colour', 'food acid'],
  },
  {
    label: 'name then number without brackets',
    input: 'Cocoa Butter, Lecithin 322, Vanilla',
    additives: ['322:both'],
    markers: ['emulsifier'],
  },
  {
    label: 'anti-caking agent and mineral salts',
    input: 'Salt, Anti-caking Agent (551), Mineral Salts (341, 450)',
    classes: ['anticaking agent', 'mineral salt'],
    additives: ['551:number', '341:number', '450:number'],
    markers: ['salt', 'anticaking_agent'],
  },
  {
    label: 'natural colours by name',
    input: 'Sugar, Glucose Syrup, Natural Colours (Paprika Extract, Beetroot Red), Flavour',
    classes: ['colour'],
    markers: ['sugar', 'colour', 'flavour'],
    proposed: ['glucose_syrup'],
    additives: ['160c:name', '162:name'],
    unresolved: [],
  },
  {
    // 1422 is an accepted thickener marker by number; the text also matches the
    // proposed modified_starch marker, and both are reported (#39).
    label: 'modified starch as a thickener number',
    input: 'Water, Cream, Thickener (Modified Starch (1422)), Salt',
    additives: ['1422:both'],
    markers: ['thickener', 'salt'],
    proposed: ['modified_starch'],
  },
  {
    label: 'preservatives with sulphites',
    input: 'Grapes, Preservative (220). Contains Sulphites.',
    top: ['Grapes', 'Preservative'],
    additives: ['220:number'],
    contains: ['Sulphites'],
  },
  {
    label: '"May contain traces of" with "and"',
    input:
      'Dark Chocolate (Cocoa Mass, Sugar, Cocoa Butter). May contain traces of Milk, Peanuts and Tree Nuts.',
    mayContain: ['Milk', 'Peanuts', 'Tree Nuts'],
    contains: [],
  },
  {
    label: 'made on shared equipment',
    input:
      'Rolled Oats, Honey (8%), Coconut. Made on equipment that also processes peanuts, tree nuts and sesame.',
    percents: { Honey: 8 },
    markers: ['honey'],
    mayContain: ['peanuts', 'tree nuts', 'sesame'],
  },
  {
    label: 'country-of-origin sentence after the allergen statement',
    input:
      'Milk, Cultures, Salt, Enzyme (Rennet). Contains Milk. Made in Australia from local ingredients.',
    contains: ['Milk'],
    notes: ['Made in Australia from local ingredients'],
    classes: ['enzyme'],
  },
  {
    label: 'contains statement after a comma',
    input: 'Water, Soybeans (12%), Calcium Phosphate, Contains: Soy',
    top: ['Water', 'Soybeans', 'Calcium Phosphate'],
    contains: ['Soy'],
  },
  {
    label: 'sliced bread with vitamins and a long tail',
    input:
      'Wheat Flour, Water, Wheat Gluten, Yeast, Iodised Salt, Canola Oil, Vinegar, Emulsifiers (481, 472e), Soy Flour, Vitamins (Thiamin, Folic Acid). Contains Wheat, Soy.',
    markers: ['gluten', 'salt', 'vegetable_oil', 'emulsifier'],
    proposed: ['vinegar'],
    additives: ['481:number', '472e:number'],
    contains: ['Wheat', 'Soy'],
  },
  {
    label: 'flavoured yoghurt',
    input:
      'Milk, Skim Milk Powder, Sugar, Strawberry (8%), Thickener (1442), Gelatine, Natural Flavour, Colour (Carmine), Cultures.',
    markers: ['sugar', 'thickener', 'flavour', 'colour'],
    proposed: [],
    additives: ['1442:number', '120:name'],
    unresolved: [],
  },
  {
    label: 'diet soft drink',
    input:
      'Carbonated Water, Food Acids (338, 331), Flavour, Sweeteners (951, 950), Preservative (211), Caffeine. Contains Phenylalanine.',
    additives: ['338:number', '331:number', '951:number', '950:number', '211:number'],
    classes: ['food acid', 'sweetener', 'preservative'],
    markers: ['flavour', 'sweetener', 'preservative'],
    contains: ['Phenylalanine'],
  },
  {
    label: 'instant noodles with two components',
    input:
      'Noodles (85%) [Wheat Flour, Palm Oil, Salt, Mineral Salts (451, 500, 501), Thickener (412), Antioxidant (319)], Seasoning (15%) [Salt, Sugar, Flavour Enhancer (621), Garlic, Yeast Extract, Colour (150c)].',
    top: ['Noodles', 'Seasoning'],
    percents: { Noodles: 85, Seasoning: 15 },
    additives: [
      '451:number',
      '500:number',
      '501:number',
      '412:number',
      '319:number',
      '621:number',
      '150c:number',
    ],
    markers: [
      'vegetable_oil',
      'salt',
      'thickener',
      'antioxidant',
      'sugar',
      'flavour_enhancer',
      'colour',
    ],
    proposed: ['yeast_extract'],
  },
  {
    label: 'ham with curing salts',
    input:
      'Pork (85%), Water, Salt, Dextrose, Mineral Salts (451, 452), Antioxidant (316), Preservative (250), Smoke Flavour.',
    markers: ['salt', 'dextrose', 'antioxidant', 'preservative', 'curing_salt', 'flavour'],
    additives: ['451:number', '452:number', '316:number', '250:number'],
  },
  {
    label: 'margarine spread',
    input:
      'Vegetable Oils (65%), Water, Salt (1.5%), Emulsifiers (Soy Lecithin, 471), Preservative (202), Acid (330), Natural Colour (160a), Vitamins A & D, Flavour.',
    percents: { 'Vegetable Oils': 65, Salt: 1.5 },
    additives: ['322:name', '471:number', '202:number', '330:number', '160a:number'],
    classes: ['emulsifier', 'preservative', 'food acid', 'colour'],
  },
  {
    label: 'cheese slices with emulsifying salts',
    input:
      'Cheese (60%), Water, Milk Solids, Emulsifying Salts (331, 339), Salt, Acidity Regulator (270).',
    classes: ['emulsifying salt', 'acidity regulator'],
    markers: ['emulsifying_salt', 'salt'],
    additives: ['331:number', '339:number', '270:number'],
  },
  {
    label: 'protein powder',
    input:
      'Whey Protein Isolate (Milk), Whey Protein Concentrate (Milk), Cocoa, Natural Flavours, Thickener (Xanthan Gum), Sweetener (Steviol Glycosides). Contains Milk.',
    markers: ['protein_isolate', 'protein_concentrate', 'flavour', 'thickener', 'sweetener'],
    unresolved: ['Sweetener (Steviol Glycosides)'],
    contains: ['Milk'],
  },
  {
    label: 'muesli bar with glucose syrup and humectant',
    input:
      'Rolled Oats (35%), Glucose Syrup, Sugar, Rice Bubbles (Rice, Sugar, Salt), Vegetable Oil, Humectant (Glycerol), Honey (2%), Inulin, Emulsifier (Soy Lecithin), Natural Flavour. Contains Gluten, Soy.',
    proposed: ['glucose_syrup', 'humectant'],
    markers: ['sugar', 'salt', 'vegetable_oil', 'honey', 'isolated_fibre', 'emulsifier', 'flavour'],
    classes: ['humectant', 'emulsifier'],
  },
  {
    label: 'stock cube',
    input:
      'Salt, Maltodextrin, Flavour Enhancers (621, 627, 631), Hydrolysed Vegetable Protein, Vegetable Fat, Sugar, Spices, Yeast Extract, Colour (Caramel III).',
    markers: ['salt', 'maltodextrin', 'flavour_enhancer', 'hydrolysed_protein', 'sugar', 'colour'],
    unresolved: ['Flavour Enhancers (621)', 'Flavour Enhancers (627)', 'Flavour Enhancers (631)'],
  },
  {
    label: 'ice cream with several stabilisers',
    input:
      'Reconstituted Milk Solids, Sugar, Cream (15%), Glucose Syrup, Whey Powder, Emulsifier (471), Vegetable Gums (412, 410, 407), Flavour, Colours (160b, 100).',
    markers: ['sugar', 'whey', 'emulsifier', 'thickener', 'flavour', 'colour'],
    additives: [
      '471:number',
      '412:number',
      '410:number',
      '407:number',
      '160b:number',
      '100:number',
    ],
  },
  {
    label: 'a semicolon separator',
    input: 'Water; Sugar; Lemon Juice (5%); Preservative (202)',
    top: ['Water', 'Sugar', 'Lemon Juice', 'Preservative'],
    percents: { 'Lemon Juice': 5 },
  },
  {
    label: 'decimal comma percentage',
    input: 'Tomatoes (61,5%), Water, Salt',
    percents: { Tomatoes: 61.5 },
  },
  {
    label: 'numbers separated by a comma without a space',
    input: 'Pork, Mineral Salts (451,452), Salt',
    additives: ['451:number', '452:number'],
  },
  {
    label: 'modified starch declared by name',
    input: 'Water, Modified Maize Starch, Salt',
    markers: ['salt'],
    proposed: ['modified_starch'],
  },
  {
    label: 'minimum percentage',
    input: 'Beef (Min. 80%), Water, Salt',
    percents: { Beef: 80 },
  },
  {
    label: 'empty commas and stray spaces are tolerated',
    input: '  Water ,, Sugar ,  Salt , ',
    top: ['Water', 'Sugar', 'Salt'],
  },
  {
    label: 'line breaks from the page',
    input: 'Wheat Flour,\nSugar,\n  Cocoa (5%)',
    top: ['Wheat Flour', 'Sugar', 'Cocoa'],
  },
  {
    label: 'E-number with a space and a dash',
    input: 'Water, E 330, E-211',
    additives: ['330:number', '211:number'],
  },
  {
    label: 'canola lecithin matches the emulsifier class by suffix',
    input: 'Sugar, Cocoa, Canola Lecithin',
    markers: ['sugar', 'emulsifier'],
  },
  {
    label: 'peanut butter is not an animal fat',
    input: 'Peanut Butter, Cocoa Butter, Butter',
    markers: ['animal_fat'],
  },
  {
    label: 'folic acid is a vitamin, not a food acid',
    input: 'Wheat Flour, Folic Acid, Thiamin',
    markers: [],
    proposed: [],
  },
  // ── Unparsed ───────────────────────────────────────────────────────────────
  { label: 'null', input: null, reason: 'empty' },
  { label: 'empty string', input: '   ', reason: 'empty' },
  {
    label: 'unclosed bracket',
    input: 'Sugar, Emulsifiers (Soy Lecithin, Salt',
    reason: 'unbalanced_brackets',
  },
  { label: 'extra closing bracket', input: 'Sugar), Salt', reason: 'unbalanced_brackets' },
  {
    label: 'mismatched bracket types',
    input: 'Seasoning [Salt, Sugar), Water',
    reason: 'unbalanced_brackets',
  },
  {
    label: 'placeholder text',
    input: 'See packaging for ingredients',
    reason: 'not_an_ingredient_list',
  },
  { label: 'N/A', input: 'N/A', reason: 'not_an_ingredient_list' },
  { label: 'markup', input: '<p>Sugar, Salt</p>', reason: 'not_an_ingredient_list' },
  { label: 'no letters', input: '12, 34, %', reason: 'not_an_ingredient_list' },
  {
    label: 'prose instead of a list',
    input:
      'Our delicious cookies are made with the finest ingredients sourced from local farmers across regional Australia',
    reason: 'not_an_ingredient_list',
  },
  {
    label: 'only an allergen statement',
    input: 'Contains: Milk, Soy.',
    reason: 'not_an_ingredient_list',
  },
  {
    label: 'a bracket with no name',
    input: 'Sugar, (Salt, Pepper)',
    reason: 'not_an_ingredient_list',
  },
  {
    label: 'truncated with an ellipsis',
    input: 'Water, Sugar, Salt, Wheat Fl...',
    reason: 'truncated',
  },
  {
    label: 'truncated with "Read more"',
    input: 'Water, Sugar, Salt … Read more',
    reason: 'truncated',
  },
  {
    label: 'review: white bread',
    input:
      'Wheat Flour, Water, Yeast, Salt, Vinegar, Vegetable Oil (Canola), Soy Flour, Emulsifiers (481, 472e, 471), Preservative (282), Vitamins (Thiamin, Folic Acid)',
    additives: ['481:number', '472e:number', '471:number', '282:number'],
    markers: ['salt', 'vegetable_oil', 'emulsifier', 'preservative'],
    proposed: ['vinegar'],
    children: { Vitamins: ['Thiamin', 'Folic Acid'] },
  },
  {
    label: 'review: milk chocolate',
    input: 'Milk Solids, Sugar, Cocoa Butter, Cocoa Mass, Emulsifiers (Soy Lecithin, 476), Flavour',
    additives: ['322:name', '476:number'],
    markers: ['sugar', 'emulsifier', 'flavour'],
    proposed: [],
    unresolved: [],
  },
  {
    label: 'review: canned tomatoes (proposed acid marker only)',
    input: 'Tomatoes (98%), Acidity Regulator (Citric Acid)',
    percents: { Tomatoes: 98 },
    markers: [],
    proposed: ['acidity_regulator'],
  },
  {
    label: 'review: acids are never accepted markers',
    input:
      'Ascorbic Acid, Acetic Acid, Lactic Acid (270), Sorbic Acid, Omega-3 Fatty Acids (DHA), Folic Acid',
    additives: ['270:both', '200:name'],
    markers: [],
    proposed: ['acidity_regulator'],
    // Ascorbic (300) and acetic (260) acids have no entry yet (#68).
    unresolved: ['Ascorbic Acid', 'Acetic Acid', 'Lactic Acid (270)'],
  },
  {
    label: 'review: nested seasoning in square brackets',
    input:
      'Potatoes, Vegetable Oils (Sunflower, Canola) (35%), Seasoning [Salt, Maltodextrin, Flavour Enhancers (621, 635), Food Acid (Citric Acid), Natural Colour (Paprika Extract)]',
    top: ['Potatoes', 'Vegetable Oils', 'Seasoning'],
    percents: { 'Vegetable Oils': 35 },
    children: {
      Seasoning: ['Salt', 'Maltodextrin', 'Flavour Enhancers', 'Food Acid', 'Natural Colour'],
    },
    additives: ['621:number', '635:number', '160c:name'],
    markers: ['vegetable_oil', 'salt', 'maltodextrin', 'flavour_enhancer', 'colour'],
  },
  {
    label: 'preservatives named rather than numbered, with US spellings',
    input:
      'Pork (80%), Water, Salt, Preservatives (Sodium Metabisulfite, Sodium Nitrite), Calcium Propanoate, Potassium Sorbate, Natamycin',
    additives: ['223:name', '250:name', '282:name', '202:name', '235:name'],
    entries: ['223', '250', '282', '202', '235'],
    unresolved: [],
  },
  {
    label: 'review: deli meat with nested number and E-number',
    input:
      'Beef (75%), Salt, Preservative (223 (Sulphites)), Antioxidant (E301), Colour (Cochineal (120)). Contains: Sulphites.',
    additives: ['223:both', '301:number', '120:both'],
    unresolved: ['Antioxidant (E301)'],
    contains: ['Sulphites'],
  },
  {
    label: 'review: margarine with source notes',
    input:
      'Flour (Wheat), Margarine [Vegetable Oil, Emulsifiers (471, 322 from soy), Antioxidant (307b from soy), Colour (160a)], Raising Agents (450, 500)',
    additives: [
      '471:number',
      '322:number',
      '307b:number',
      '160a:number',
      '450:number',
      '500:number',
    ],
    proposed: ['raising_agent'],
  },
  {
    label: 'review: oat bar with statements',
    input:
      'Wholegrain Oats (62%), Sugar, Golden Syrup, Emulsifier (Soy Lecithin), Antioxidant (Vitamin E). Contains Gluten; Soy. Made on equipment that also processes peanuts and tree nuts.',
    top: ['Wholegrain Oats', 'Sugar', 'Golden Syrup', 'Emulsifier', 'Antioxidant'],
    contains: ['Gluten', 'Soy'],
    mayContain: ['peanuts', 'tree nuts'],
  },
  {
    label: 'review: sub-numbers and E-numbers resolve through src/evidence',
    input: 'Colour (E171), Lecithin E322(ii), Thickener (INS 466), Acid (e-296)',
    additives: ['171:number', '322(ii):both', '466:number', '296:number'],
    entries: ['171', '466', '296'],
  },
  // ── Leading preambles (data/preambles.yaml, #39) ──────────────────────────────
  {
    label: 'country-of-origin preamble before the list',
    input: 'Made in Australia from at least 90% Australian ingredients. Rolled Oats (100%).',
    top: ['Rolled Oats'],
    notes: ['Made in Australia from at least 90% Australian ingredients'],
  },
  {
    label: 'two preambles, then an "Ingredients:" heading',
    input:
      'Product of Thailand, packed in Australia. Packed in Australia from imported ingredients. Ingredients: Jasmine Rice.',
    top: ['Jasmine Rice'],
    notes: [
      'Product of Thailand, packed in Australia',
      'Packed in Australia from imported ingredients',
    ],
  },
  {
    label: 'preamble with a decimal and brackets inside it',
    input: 'Made in Australia from at least 2.5% (by weight) local ingredients. Milk, Salt.',
    top: ['Milk', 'Salt'],
    notes: ['Made in Australia from at least 2.5% (by weight) local ingredients'],
  },
  {
    label: 'preamble with no full stop: the whole text is a preamble',
    input: 'Made in Australia from local and imported ingredients',
    reason: 'not_an_ingredient_list',
  },
  {
    // Not stripped (else "Oats" would parse): a leading allergen statement leaves
    // no ingredients, as before #39.
    label: 'a leading allergen statement is never stripped as a preamble',
    input: 'Made in a factory that also processes peanuts. Oats.',
    reason: 'not_an_ingredient_list',
  },
  {
    label: 'a preamble only counts at the start',
    input: 'Rolled Oats. Made in Australia from local ingredients.',
    top: ['Rolled Oats', 'Made in Australia from local ingredients'],
    notes: [],
  },
  {
    label: 'an ingredient that only begins like a prefix is kept',
    input: 'Productive Grain Mix (Wheat, Barley), Salt',
    top: ['Productive Grain Mix', 'Salt'],
    notes: [],
  },

  // ── Fortificants (data/fortificants.yaml, #39) ────────────────────────────────
  {
    label: 'iodised salt as two ingredients',
    input: 'Salt, Potassium Iodide',
    top: ['Salt', 'Potassium Iodide'],
    markers: ['salt'],
    fortificants: ['Potassium Iodide'],
  },
  {
    label: 'vitamins and minerals lists in a breakfast cereal',
    input:
      'Wholegrain Wheat (97%), Sugar, Salt, Barley Malt Extract, Vitamins (Niacin, Thiamin, Riboflavin, Folate), Minerals (Iron, Zinc Oxide)',
    fortificants: [
      'Vitamins',
      'Niacin',
      'Thiamin',
      'Riboflavin',
      'Folate',
      'Minerals',
      'Iron',
      'Zinc Oxide',
    ],
    additives: ['101:name'],
  },
  {
    label: 'riboflavin outside a vitamins list stays an additive, not a fortificant',
    input: 'Sugar, Riboflavin',
    additives: ['101:name'],
    fortificants: [],
  },
  {
    label: 'calcium carbonate counts only in a minerals list',
    input: 'Milk, Calcium Carbonate, Minerals (Calcium Carbonate, Zinc)',
    fortificants: ['Minerals', 'Calcium Carbonate', 'Zinc'],
  },
  {
    label: 'short vitamin names in a list, and "Vitamins & Minerals"',
    input: 'Oats, Vitamins & Minerals (B1, B12, D3, Iron)',
    top: ['Oats', 'Vitamins & Minerals'],
    fortificants: ['Vitamins & Minerals', 'B1', 'B12', 'D3', 'Iron'],
  },
  {
    label: 'a vitamins heading with an unrecognised item is not neutral',
    input: 'Oats, Vitamins (Thiamin, Coenzyme Q10)',
    fortificants: ['Thiamin'],
  },
  {
    label: 'enriched flour from a real Coles label',
    input: 'Wheat Flour (Thiamin, Folic Acid), Water, Salt, Yeast',
    children: { 'Wheat Flour': ['Thiamin', 'Folic Acid'] },
    fortificants: ['Thiamin', 'Folic Acid'],
  },
];
