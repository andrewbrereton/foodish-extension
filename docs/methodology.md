# Foodish methodology

Status: draft, 1 December 2026

## How entries are compiled

Each additive entry is compiled from regulators' documents (FSANZ, EFSA, JECFA, FDA, IARC) and peer-reviewed studies, using the published rules on this page. Every source is cited on the entry's page. The entries and this methodology have **not** been reviewed by a nutrition professional. Some interpretation choices are still open to correction; see [Provisional decisions](#provisional-decisions-dec-2026).

**Corrections are welcome.** If an entry misstates a source, misses a stronger one, or sits at the wrong level, [open an evidence correction](https://github.com/andrewbrereton/foodish-extension/issues/new?template=evidence-correction.yml) on the public repository with the additive number, the claim, and a link to the source (a peer-reviewed paper or a regulator's document).

**Call for reviewers.** Qualified people, such as accredited practising dietitians and researchers in nutrition or food science, are invited to review entries or the rules. Open an issue on the [public repository](https://github.com/andrewbrereton/foodish-extension/issues) to get in touch. A review is recorded on an entry only when a named reviewer has actually checked it.

Licence: [CC BY-SA 4.0](../data/LICENSE). Copyright Foodish contributors.

This page explains how Foodish describes a product. It covers what Foodish measures, where the rules come from, and where they fall short. The data behind it is public in [`data/`](../data/).

## Three separate axes

Foodish reports three things about each product. They answer different questions, so they are never added together or merged into one score.

| Axis | Question it answers | Scale |
| --- | --- | --- |
| Processing | How was this food made? | NOVA group 1 to 4 |
| Additive evidence | What does research say about each additive in it? | Evidence level 0 to 3, per additive |
| Nutrition | What is in it per 100 g? | Energy (kJ), protein, fat, saturated fat, carbohydrate, sugars, fibre, sodium, from the pack |

A product can be NOVA 4 with no additive of concern. A product can be NOVA 3 and high in sodium. Each axis is shown on its own.

Regulatory status (for example, approval by Food Standards Australia New Zealand or a European Food Safety Authority re-evaluation) is shown as a separate badge. It is never folded into an evidence level.

## Processing: NOVA

### What the groups mean

NOVA groups foods by the nature, extent and purpose of the processing they go through. It was developed by Carlos Monteiro and colleagues at the University of São Paulo. Foodish uses the definitions published by the NOVA authors [1, 2, 3].

| Group | Name | Definition (summarised from [2], Table 1) | Examples |
| --- | --- | --- | --- |
| 1 | Unprocessed or minimally processed foods | Edible parts of plants, animals, fungi or algae, and water. May be cleaned, dried, ground, chilled, frozen, pasteurised, fermented (non-alcoholic) or packed. Nothing is added except, infrequently, additives that preserve the food. | Fresh fruit and vegetables, plain milk, eggs, meat cuts, plain rice, dried legumes, plain nuts, plain yoghurt |
| 2 | Processed culinary ingredients | Substances taken from group 1 foods or from nature, used to prepare, season and cook. | Salt, sugar, honey, vegetable oils, butter, lard, starch |
| 3 | Processed foods | Group 1 foods with group 2 ingredients added, made by methods such as canning, bottling, curing or non-alcoholic fermentation. Usually two or three ingredients. | Canned vegetables in brine, fruit in syrup, salted nuts, cured meats, simple cheeses, bread made only from flour, water, salt and yeast |
| 4 | Ultra-processed foods | Formulations of ingredients, mostly of exclusive industrial use, made by a series of industrial processes. They contain substances of no or rare culinary use and/or classes of additives that make the product palatable or more appealing. | Soft drinks, packaged snacks, confectionery, mass-produced packaged bread, reconstituted meat products, flavoured yoghurts, many snack and protein bars |

NOVA is a definition. It describes how a food was made. It is not a health claim, and NOVA group alone does not describe the effect of a particular product on a particular person. Research on the health associations of ultra-processed food is summarised under [Why processing is reported](#why-processing-is-reported).

### How Foodish assigns a group

Foodish reads the ingredient list as printed on the retailer's product page. It then applies these rules, in order:

1. **No usable ingredient list.** If the list is missing, cannot be parsed, or is only in an image, the product is **unknown**. Foodish never guesses a group. The only exception is the fresh products in rule 2.
2. **Single-ingredient fresh product.** A product with one ingredient that is a group 1 food (for example, "bananas", "beef mince", "full cream milk") is **NOVA 1**. Fresh produce, meat and seafood sold loose or without an ingredient list are assigned NOVA 1 by category. The categories are listed in [`data/fresh-categories.yaml`](../data/fresh-categories.yaml). This applies only when the page has no ingredient text at all; an image-only or unreadable list stays unknown.
3. **Any NOVA 4 marker present.** If the list contains at least one NOVA 4 marker, the product is **NOVA 4**. This follows the NOVA authors' practical rule: one characteristic ingredient or additive class is enough [1, 2]. Markers are of two kinds:
   - *Additive classes*: flavour, flavour enhancer, colour, emulsifier, emulsifying salt, sweetener, thickener (including vegetable gum and modified starch), gelling agent, glazing agent, bulking agent, antifoaming agent, foaming agent, carbonating agent.
   - *Food substances of no or rare culinary use*: protein isolates and concentrates, casein, whey, isolated gluten, lactose, hydrolysed proteins, mechanically separated meat, maltodextrin, dextrose, fructose and high-fructose corn syrup, invert sugar, fruit juice concentrate, hydrogenated or interesterified oils, and isolated soluble or insoluble fibre (such as inulin or chicory root fibre).
4. **Group 1 foods with group 2 ingredients, or with additives.** If there is no NOVA 4 marker, and the list combines group 1 foods with group 2 ingredients (salt, sugar, oil, butter) or with additives that preserve the food (preservatives, antioxidants), the product is **NOVA 3**. Foodish reads this rule conservatively: any other additive that is not a NOVA 4 marker (for example, "Food Acid (330)", "Malic Acid", "Mineral Salt") also gives **NOVA 3**, and so does an ingredient that matches a marker Foodish has not adopted (see below). So a fruit bar of dates, apples and malic acid is NOVA 3, not NOVA 1. The same applies to an additive Foodish has **not yet assessed**: a code number with no entry in the evidence file, or a chemical name that is not in it yet, such as "Magnesium Sulphate" or "Succinic Acid" (a mineral salt name, or a name ending in "-ic acid"). It is listed as "not yet assessed" and makes the product at least **NOVA 3**; it is never counted as a group 1 food.
5. **Group 2 only.** A product made only of group 2 ingredients (such as olive oil, iodised salt, golden syrup, or table salt with an anticaking agent) is **NOVA 2**. An anticaking agent does not change this, because the NOVA authors list "table salt with added drying agents" in group 2 [2]. Any other additive gives NOVA 3 (rule 4).
6. **Group 1 only.** A product made only of group 1 foods (such as mixed frozen vegetables, or rolled oats) is **NOVA 1**. Foodish treats any ingredient that is not a marker, a group 2 ingredient, an additive (assessed or not) or a fortificant (see below) as a group 1 food.

Before these rules are applied, a sentence at the start of the text that is not an ingredient, such as "Made in Australia from at least 90% Australian ingredients." or "Product of Thailand.", is set aside as a note. Only sentences at the very start are removed, and only when they begin with one of the phrases in [`data/preambles.yaml`](../data/preambles.yaml). If the whole text is such a sentence, the product is unknown.

#### Fortificants

Vitamins and minerals added to fortify a food, such as thiamin and folic acid in flour, iodine in salt, or "Vitamins (Niacin, Riboflavin)" and "Minerals (Iron, Zinc Oxide)" in a breakfast cereal, are **neutral**. They do not count as group 1 foods, as group 2 ingredients or as additives, so they never move a product to another group. Adding a nutrient does not change how a food was made, and in Australia some fortification is required by the Food Standards Code (for example, thiamin and folic acid in bread-making flour, and iodised salt in bread). So "Salt, Potassium Iodide" is NOVA 2, not NOVA 3, and "Wheat Flour (Thiamin, Folic Acid)" is NOVA 1.

- The recognised names are listed in [`data/fortificants.yaml`](../data/fortificants.yaml). Anything not listed is counted as usual.
- Some names are also additives: riboflavin is a colour (101), calcium carbonate a mineral salt (170), ascorbic acid an antioxidant (300). These are neutral only inside a list headed "Vitamins" or "Minerals". Elsewhere they count as additives (rule 4). Either way, an additive keeps its evidence level on the additive axis.
- A "Vitamins (…)" or "Minerals (…)" heading is neutral only when every item under it is a recognised fortificant.
- A list that names nothing but fortificants is **unknown**: there is no food to classify.

The full list of markers, with Australian label spellings and a source for each, is in [`data/nova-markers.yaml`](../data/nova-markers.yaml). Australian labels name additives by class, often followed by a code number or name, such as "Thickener (1442)" or "Emulsifier (soy lecithin)" [7, 8]. Foodish matches the class name, and for some additives the code number.

Foodish counts only the markers that the NOVA authors name in their lists for identifying ultra-processed foods [1, 2]. It does not call a product ultra-processed on its own judgement. Some entries in the file are marked `basis: extension`: candidates beyond those lists, such as humectant, firming agent, glucose syrup, modified starch (printed without a code number), textured vegetable protein and yeast extract. These are marked `status: not_adopted` and are kept in the file for reference only. A not-adopted marker never makes a product NOVA 4 or NOVA 2, but an ingredient that matches one is not counted as a group 1 food either, so it gives NOVA 3 at most (rule 4). For example, "Rolled Oats, Glucose Syrup" is NOVA 3. The same applies to an entry still marked `status: proposed`, while a decision on it is pending.

Golden syrup and gelatine are ordinary ingredients, not markers. Both count as group 2 culinary ingredients: golden syrup like sugar, and gelatine as a substance extracted from animal foods and used in home cooking. So "Golden Syrup" on its own is NOVA 2, and "Rolled Oats, Golden Syrup" is NOVA 3.

### Why processing is reported

An umbrella review of 45 pooled analyses (almost 10 million participants) found that greater exposure to ultra-processed food was associated with higher risk of 32 of the health parameters studied [4]. Evidence was graded convincing for cardiovascular disease mortality, type 2 diabetes, anxiety and common mental disorders. Most of the included studies are observational. They show associations, not cause and effect. Foodish reports the NOVA group so you can see it. It does not tell you what to buy.

## Additive evidence ladder

Each additive Foodish recognises has an entry in [`data/additives.yaml`](../data/additives.yaml), keyed by its International Numbering System (INS) number. Each entry has one evidence level, set from peer-reviewed research and regulators' documents, with citations.

| Level | Meaning |
| --- | --- |
| 3 | Controlled human trials show an adverse effect. This needs a controlled human trial of the additive on its own (not a mixture) that reports an adverse clinical outcome or symptom, not only a change in a biomarker, and that is not contradicted by a larger, placebo-controlled trial of similar or higher dose. |
| 2 | Prospective human cohort studies show associations with an adverse outcome. |
| 1 | Animal or laboratory evidence only. |
| 0 | No concerns found in the reviewed literature. |

A biomarker is a measurement such as blood glucose, insulin sensitivity, hormone levels, gut permeability, inflammatory markers or the make-up of gut bacteria. A change in one can matter, but on its own it is not an adverse effect for level 3. A trial that meets the rest of the bar but reports only biomarker changes supports at most level 2 if cohort evidence exists, and level 1 otherwise. When a trial meets the bar but a larger placebo-controlled trial at a similar or higher dose found no effect, the level stays at 2 (for example aspartame, 951).

The level describes the type of evidence, not the size of any risk. Levels are set per additive. Being a NOVA 4 marker does not raise an additive's evidence level, and an additive's evidence level does not change the product's NOVA group.

Five rules decide which evidence counts towards a level. They are provisional (see [Provisional decisions](#provisional-decisions-dec-2026)).

- **Attribution.** A level reflects evidence about that additive. A controlled trial of a mixture, where each additive's own effect can't be separated, supports at most level 2 for each additive in it. Level 3 needs a controlled trial of the additive on its own that shows an adverse effect. For example, the Southampton trial gave children mixtures of colours with sodium benzoate, so it supports at most level 2 for each of those colours.
- **Dose and population.** Evidence from doses far above those used in food, or from a specific high-risk group, does not set the level for the additive's use in food. The summary gives it as context. For example, high-dose beta-carotene supplements raised lung cancer rates in smokers, but carotenes used as a food colour are not rated on that basis.
- **Allergy and intolerance.** Reactions that affect only a small number of sensitive people are not on the ladder and do not raise the level. The summary states them.
- **Disputed studies.** A study that a regulator judged unreliable, and that no other study supports, does not set the level. The summary may mention it, and may say when a regulator could not complete its assessment.
- **Read-across.** A level reflects evidence about that additive or a chemically equivalent form that delivers the same active species at food-use doses. For example, the sodium, potassium and calcium salts of one acid may be read across when the active species is the anion and a regulator (EFSA or JECFA) assesses them as one group with a group ADI. The summary states the read-across, for example: "Evidence is from studies of calcium propionate; the potassium salt delivers the same propionate ion." A grouping by either EFSA or JECFA (the Joint FAO/WHO Expert Committee on Food Additives) is enough. Where neither groups the forms, or either has found that a form's toxicology differs, read-across does not set the level. For example, sodium sorbate (201) is not read across from potassium sorbate, because EFSA's group ADI leaves it out and EFSA noted positive genotoxicity data on it.

An additive that a cohort counted only in a group total (for example "total sorbates") and did not analyse on its own takes the level of the group finding, and its summary says it was counted "as part of total sorbates". Where the additive was analysed on its own, its own result sets the level, not the group's. For example, sulphur dioxide (220) showed no association when analysed on its own, so it is not given the level of the total-sulphites finding.

Emulsifiers illustrate the difference between the levels:

- A randomised controlled feeding trial gave healthy adults either an emulsifier-free diet or the same diet with 15 g a day of carboxymethylcellulose (CMC, 466) for 11 days. The CMC group reported modestly more abdominal pain after meals, a symptom, and also had lower gut microbiota diversity and lower faecal short-chain fatty acids, which are biomarkers [5]. The symptom finding is what meets the level-3 bar. The trial was small, 16 participants in total, and the authors note the dose likely exceeds most people's intake.
- In the French NutriNet-Santé cohort, higher intakes of some emulsifiers were associated with higher risk of cardiovascular disease (celluloses, including CMC, and mono- and diglycerides of fatty acids, 471 and 472) [6a], cancer (mono- and diglycerides of fatty acids, 471, and carrageenans, 407) [6b] and type 2 diabetes (carrageenans, guar gum, xanthan gum and others) [6c]. These are observational studies.

Where each emulsifier sits on the ladder is set in `additives.yaml` and reviewed there, not on this page.

### Regulatory badges

Regulatory status is shown next to the evidence level as a separate badge. Examples: "Permitted in Australia (FSANZ)", "Re-evaluated by EFSA" with the year, "Not permitted in the EU". Approval and evidence answer different questions. An additive can be approved and still have level-2 evidence, because cohort findings may post-date the last review.

## Default colours

Each product gets one colour on search pages and product tiles. The colour is a summary of the processing and additive axes, using thresholds you can change in settings. It is always shown with a text label, never colour alone. Nutrition does not affect the colour.

| Colour | Default rule |
| --- | --- |
| Green | NOVA 1, 2 or 3, and no additive at evidence level 2 or higher |
| Amber | NOVA 4, or any additive at evidence level 2 |
| Red | Any additive at evidence level 3, or a match with one of your watch-lists |
| Grey | Unknown: no ingredient list, an unparseable or cut-off list, or ingredients shown only in an image |

The highest matching rule wins: red over amber over green. Grey is never treated as green. A grey product stays grey even if you have a watch-list, because the list could not be checked; Foodish says so next to the label. The label next to the colour gives its reason, such as "2 additives at level 2", "On your watch-list", "No flagged additives" or "Ingredients unknown"; the product panel and the list-page badges use the same label.

Additives that Foodish has not yet assessed do not affect the colour. An additive identified by its INS number but with no entry in `additives.yaml`, or a chemical name with no entry such as "Magnesium Sulphate" or "Succinic Acid", has no evidence level, so a product with such additives can still be green (the name still makes it at least NOVA 3). The product panel marks each one "Not yet assessed" and says how many there are next to the colour (for example, "1 additive not yet assessed"). The list-page badges show the colour's label only. An additive named only by its class, such as "Emulsifier", cannot be identified at all; it is shown as "not specified" and also does not change the colour.

## Cart summary

The cart headline is the share of the cart's energy that comes from NOVA 4 products:

```
                Σ over NOVA 4 items  (kJ per 100 g × pack size in 100 g units × quantity)
% from NOVA 4 = ──────────────────────────────────────────────────────────────────────────── × 100
                Σ over all items with known data  (kJ per 100 g × pack size in 100 g units × quantity)
```

For drinks, kJ per 100 mL and pack size in 100 mL units are used.

- An item counts in the denominator only if Foodish knows its NOVA group, its energy per 100 g (or 100 mL) and its pack size.
- Items with any of these unknown are left out of the percentage. They are listed separately as "unknown", with their count and their share of the cart's price.
- The figure is energy, not weight or price, because the dietary share of ultra-processed food is commonly reported as a share of energy intake [2].

- Pack sizes come from the cart line (on Coles, the size after the last "|" in the title), else from Foodish's product record. A size given as approximate ("approx. 170g") is used and the summary says how many items use one. A size given as a count ("16 Pack", "each") is unknown, because it isn't an amount.
- Energy per 100 g and per 100 mL are treated alike: the pack size is read in 100 g or 100 mL units, whichever the pack states.
- Lines without a quantity (Coles shows none for unavailable items) are not part of the shop and are not counted.
- If fewer than half the lines have known data, the headline shows no percentage ("Not enough data for this shop yet"), because a precise figure over a minority of the shop would mislead. The details still list what is known and unknown.

The summary also shows, from the same data:

- **Share of spend on NOVA 4:** NOVA 4 lines' spend ÷ the spend on lines with known data. A line's spend is its price × quantity if the site shows unit prices, or its price if it shows line totals. Until that is confirmed for a site, spend figures are not shown.
- **Protein, fibre and sugars** in grams: per 100 × pack size in 100 g or 100 mL units × quantity, over every line with that nutrient and a pack size (whatever its NOVA group), with the number of items counted.
- **Watch-list:** how many items contain an additive on your watch-lists, and which.
- **Unknown items:** each one with the reason (not yet in Foodish, processing level, pack size or energy unknown) and, when spend is shown, their share of it.
- **Largest contributions:** up to five NOVA 4 items with the most energy, with each one's share of the known energy.

Everything is worked out in the browser from the local product data. Nothing about the cart is sent anywhere.

Example: a cart has 2 × 500 g of a NOVA 4 cereal at 1600 kJ/100 g (16 000 kJ) and 1 × 2 L of plain milk at 270 kJ/100 mL (5400 kJ). NOVA 4 share = 16 000 ÷ 21 400 ≈ 75%.

## Data verification (outline)

Product data comes from what contributors' browsers read on retailer pages, while contribution is on (the default, which the welcome screen explains and lets them turn off). No personal data is sent. A new or changed product record goes live only when independent contributors have sent matching data. Until then it is shown as pending. The exact agreement rules are not published, to make the system harder to game. Every confirmed change is listed at [foodish.fyi/changes](https://foodish.fyi/changes).

## Known limitations

- **Labels are not processes.** NOVA is about processing, but Foodish only sees the ingredient list. Processes such as extrusion or pre-frying are not visible on a label [1].
- **Marker lists are not exhaustive.** A product with no listed marker may still be ultra-processed. A product can also contain a marker for a reason the NOVA authors did not consider.
- **Some products may be under-called.** Foodish counts only the markers in the NOVA authors' identification lists. Candidates beyond them, such as glucose syrup, humectant or yeast extract, are not counted, so a product whose only sign of ultra-processing is one of these is shown as NOVA 3. Golden syrup and gelatine are counted as group 2 ingredients, which is a Foodish judgement. Reconstituted juice made only from concentrate and water is a further edge case.
- **Class names hide the additive.** "Emulsifier" without a number or name cannot be given an evidence level. Foodish shows it as "not specified" rather than guessing.
- **Compound ingredients.** Standard 1.2.4 does not always require the ingredients of a compound ingredient to be listed. Markers inside an undeclared compound ingredient cannot be seen.
- **Retailer pages can be wrong or out of date.** Products are reformulated. Always check the pack.
- **Image-only ingredient lists are unknown.** Foodish does not read text from images in v1.
- **Additives not yet assessed.** An additive name Foodish has no entry for is recognised only by its shape (a mineral salt such as "Magnesium Sulphate", or an "-ic acid"). It gives NOVA 3 but has no evidence level yet. An unfamiliar additive name of another shape is counted as an ingredient, as in rule 6.
- **Fortificants are set aside.** A recognised vitamin or mineral never changes the group. A fortificant name Foodish doesn't recognise is counted as an ingredient, as in rule 6.
- **Australian labels only.** Matching uses Australian label terms. Imported products with other spellings may be missed.
- **Associations are not causes.** Most evidence on ultra-processed food and on emulsifiers comes from observational studies [4, 6a, 6b, 6c].

## Worked example

**Product:** a fruit and protein bar with "Natural" in its name. The ingredient list is as read from a Woolworths product page on 30 November 2026, not from the pack, and the product may since have changed:

> Dark Chocolate 33% (Cocoa Solids 60%, Sugar, Emulsifiers (Soy Lecithin), Natural Flavour, Milk Solids), Dates 19%, Hydrolysed Collagen, Chicory Root Fibre, Soy Protein Crisps 9% (Soy Protein Isolate, Tapioca Starch, Salt), Almonds 5%, Raspberries 1.5%, Natural Flavour, Lemon Powder 0.2%, Acidity Regulator (Malic Acid).

**Markers found in the ingredient list:**

| Ingredient as printed | Marker | Type |
| --- | --- | --- |
| Emulsifiers | `emulsifier` | Additive class |
| Natural Flavour | `flavour` | Additive class |
| Hydrolysed Collagen | `hydrolysed_protein` | Food substance of no or rare culinary use |
| Chicory Root Fibre | `isolated_fibre` | Food substance of no or rare culinary use |
| Soy Protein Isolate | `protein_isolate` | Food substance of no or rare culinary use |

**Processing:** NOVA 4. One marker would be enough; this product has five. The word "Natural" in the name does not change the group, because NOVA is based on ingredients and processing, not on marketing terms. A flavour counts as a marker whether it is described as natural or artificial [2].

**Additive evidence:** Lecithin (322, from soy) and malic acid (296) are identified. Both are at evidence level 0.

**Colour:** Amber, with the label "No flagged additives" and the reason "NOVA 4 (ultra-processed)". It is amber because of the NOVA group, not because of any additive.

**Nutrition:** Shown separately from the pack's nutrition information panel.

## Provisional decisions (Dec 2026)

These choices were made in December 2026 by the maintainer, who is not a nutrition specialist. The guiding principle was caution: never overstate evidence, and be slow to call a food ultra-processed. All of them are **provisional** and open to correction: if you can show one is wrong, please [open an evidence correction](https://github.com/andrewbrereton/foodish-extension/issues/new?template=evidence-correction.yml).

- **Rules A to E** (attribution, dose and population, allergy and intolerance, disputed studies, read-across) are confirmed as written above.
- **Level-3 bar:** a controlled human trial of the additive on its own (not a mixture) that reports an adverse clinical outcome or symptom, not only a change in a biomarker, and that is not contradicted by a larger, placebo-controlled trial of similar or higher dose.
- **Own result outranks group total:** when an additive was analysed on its own, its own result sets the level, not its group's.
- **Read-across:** a group ADI from either EFSA or JECFA qualifies.
- **Level-3 entries re-checked against the bar:** tartrazine (102) and carboxymethylcellulose (466) stay at level 3; carrageenan (407) moves to level 2, because its only symptom trial studied people with ulcerative colitis (a specific high-risk group, under the dose and population rule) and stopped early with 12 people analysed. Aspartame (951) stays at level 2, because a larger placebo-controlled trial found no effect.
- **NOVA markers:** only markers in the NOVA authors' identification lists are counted. Candidates beyond them are not adopted (kept in the file for reference). Golden syrup and gelatine are ordinary group 2 ingredients.
- **Watch-list preset:** "Synthetic dyes" stays as it is and does not include synthetic carotenoids.

Every entry in `additives.yaml` has `reviewed_by: null`, which means it has not been reviewed by a named expert.

## References

1. Monteiro CA, Cannon G, Levy RB, Moubarac J-C, Louzada MLC, Rauber F, Khandpur N, Cediel G, Neri D, Martinez-Steele E, Baraldi LG, Jaime PC. Ultra-processed foods: what they are and how to identify them. *Public Health Nutrition*. 2019;22(5):936–941. [doi:10.1017/S1368980018003762](https://doi.org/10.1017/S1368980018003762)
2. Monteiro CA, Cannon G, Lawrence M, Costa Louzada ML, Pereira Machado P. *Ultra-processed foods, diet quality, and health using the NOVA classification system*. Rome: Food and Agriculture Organization of the United Nations; 2019. ISBN 978-92-5-131701-3. [openknowledge.fao.org/handle/20.500.14283/CA5644EN](https://openknowledge.fao.org/handle/20.500.14283/CA5644EN)
3. Monteiro CA, Cannon G, Moubarac J-C, Levy RB, Louzada MLC, Jaime PC. The UN Decade of Nutrition, the NOVA food classification and the trouble with ultra-processing. *Public Health Nutrition*. 2018;21(1):5–17. [doi:10.1017/S1368980017000234](https://doi.org/10.1017/S1368980017000234)
4. Lane MM, Gamage E, Du S, Ashtree DN, McGuinness AJ, Gauci S, Baker P, Lawrence M, Rebholz CM, Srour B, Touvier M, Jacka FN, O'Neil A, Segasby T, Marx W. Ultra-processed food exposure and adverse health outcomes: umbrella review of epidemiological meta-analyses. *BMJ*. 2024;384:e077310. [doi:10.1136/bmj-2023-077310](https://doi.org/10.1136/bmj-2023-077310)
5. Chassaing B, Compher C, Bonhomme B, Liu Q, Tian Y, Walters W, et al. Randomized controlled-feeding study of dietary emulsifier carboxymethylcellulose reveals detrimental impacts on the gut microbiota and metabolome. *Gastroenterology*. 2022;162(3):743–756. [doi:10.1053/j.gastro.2021.11.006](https://doi.org/10.1053/j.gastro.2021.11.006)
6. NutriNet-Santé emulsifier studies:
   - 6a. Sellem L, Srour B, Javaux G, Chazelas E, Chassaing B, Viennois E, et al. Food additive emulsifiers and risk of cardiovascular disease in the NutriNet-Santé cohort: prospective cohort study. *BMJ*. 2023;382:e076058. [doi:10.1136/bmj-2023-076058](https://doi.org/10.1136/bmj-2023-076058)
   - 6b. Sellem L, Srour B, Javaux G, Chazelas E, Chassaing B, Viennois E, et al. Food additive emulsifiers and cancer risk: results from the French prospective NutriNet-Santé cohort. *PLOS Medicine*. 2024;21(2):e1004338. [doi:10.1371/journal.pmed.1004338](https://doi.org/10.1371/journal.pmed.1004338)
   - 6c. Salame C, Javaux G, Sellem L, Viennois E, de Edelenyi FS, Agaësse C, et al. Food additive emulsifiers and the risk of type 2 diabetes: analysis of data from the NutriNet-Santé prospective cohort study. *Lancet Diabetes & Endocrinology*. 2024;12(5):339–349. [doi:10.1016/S2213-8587(24)00086-X](https://doi.org/10.1016/S2213-8587(24)00086-X)
7. Australia New Zealand Food Standards Code, Schedule 7: Food additive class names (for statement of ingredients). F2015L00477. [legislation.gov.au/F2015L00477](https://www.legislation.gov.au/F2015L00477/latest/text)
8. Australia New Zealand Food Standards Code, Standard 1.2.4: Information requirements, statement of ingredients. F2015L00392. [legislation.gov.au/F2015L00392](https://www.legislation.gov.au/F2015L00392/latest/text)

## Acknowledgements

Open Food Facts publishes its own NOVA heuristic as part of its open-source software. Foodish consulted it to cross-check coverage. The Foodish marker list was compiled from the NOVA publications above and does not copy Open Food Facts code or data. See the header of [`data/nova-markers.yaml`](../data/nova-markers.yaml).
