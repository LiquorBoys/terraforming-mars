# card-effects.json: schema

Machine-readable card effects, extracted from the engine. One record per card the engine registers
(project cards, preludes, corporations; every module, 952 cards at the lab checkout's commit).

- File: `~/src/terraforming-mars/slack-bot/claude-skill/terraforming-mars/references/card-effects.json`
- Shape: one JSON object, `{[cardName]: CardRecord}`. Keys are the engine's `CardName` values, the same strings
  the API uses (`"Deimos Down:promo"` and the like included).
- Regenerate: `cd ~/tm-claude-spike/lab/server && npx tsx ../tools/extract-card-effects.ts [out.json]`
  (extractor: `~/tm-claude-spike/lab/tools/extract-card-effects.ts`).
- Read it with `require()`; plain JSON, about 0.9 MB.

## CardRecord

| key | type | meaning |
|---|---|---|
| `name` | string | card name (same as the key) |
| `module` | string | `base`, `corpera`, `promo`, `venus`, `colonies`, `prelude`, `prelude2`, `turmoil`, `community`, `ares`, `moon`, `pathfinders`, `ceo`, `starwars`, `underworld`, `deltaProject`, `extras` |
| `compatibility` | string[] | other expansions that must be on for the card to be in the deck |
| `type` | string | `automated`, `active`, `event`, `prelude`, `corporation` |
| `cost` | number | printed cost; 0 for preludes and corporations |
| `tags` | string[] | `building space science power earth jovian venus plant microbe animal city moon mars crime wild event`; a doubled tag appears twice |
| `requirements` | Requirement[] | all must hold; empty when none |
| `victoryPoints` | null, number, `"special"`, or VP countable | see below |
| `resourceType` | string or null | resource the card holds (`Animal`, `Microbe`, `Floater`, `Science`, `Fighter`, `Asteroid`, ...) |
| `onPlay` | Effect or null | what happens when played, from the declarative `behavior` |
| `action` | Effect or null | the repeatable blue-card action, from the declarative `action`. One use per generation. |
| `hasAction` | boolean | true when the card has an action at all, declarative or hand-written |
| `custom` | boolean | true when the class has logic the declarative data does not capture; see `customLevel` |
| `customLevel` | `none`, `constraint`, `effect` | `none`: `onPlay`/`action` are the whole card. `constraint`: effects are complete, only a legality check (`bespokeCanPlay`, `canAct`...) is hand-written. `effect`: some effect (on play, action, trigger, discount, VP) is hand-written, so `onPlay`/`action` are incomplete or null. |
| `hooks` | string[] | names of the methods and fields the class defines beyond the generic implementation (`bespokePlay`, `action`, `canAct`, `onCardPlayed`, `onTilePlaced`, `getCardDiscount`, `getVictoryPoints`, ...). This is the evidence for `custom`. |
| `engineRefs` | string[] | engine files outside the card classes that mention the card by name (rules living in `Player.ts`, `Colony.ts`...). Non-empty forces `customLevel: effect`. |
| `text` | string | the sentences printed on the card (description, action and effect captions), joined by ` \| `. For humans and for rating custom cards; do not parse. |
| `source` | string | path of the class, relative to the engine checkout root |
| `cardDiscount` | `{tag?, amount, per?}`[] | optional. Discount on cards played later: `amount` M€ off, for every card, or for cards with `tag` (`per: "card"` once per card, otherwise per matching tag). |
| `globalParameterRequirementBonus` | `{steps, parameter?, nextCardOnly?}` | optional. Requirement leeway (Adaptation Technology, Special Design). |
| `trSource` | object | optional. Where a hand-written card's TR comes from, e.g. `{oceans: 1}`; the engine uses it for the Reds tax. |
| `tilesBuilt` | string[] | optional. Tile type names the card places (`CITY`, `GREENERY`, `OCEAN`, `CAPITAL`, ...). |
| `reserveUnits` | units | optional. Resources that must be kept back to play the card. |
| `protectedResources` | true | optional. Resources on it cannot be removed by others. |
| `startingMegaCredits`, `cardCost`, `firstAction`, `initialActionText` | | corporations only (and `startingMegaCredits` on some preludes). `firstAction` is an Effect. |
| `raw` | object | `{behavior, action, firstAction, victoryPoints, metadataVictoryPoints}` exactly as the engine holds them (tile types as numbers), so nothing is lost in normalising. |

### Requirement

`{type, count, max, all}` plus `tag`, `production` or `party` when the type needs one.

- `type`: `tag`, `oxygen`, `temperature`, `oceans`, `venus`, `tr`, `greeneries`, `cities`, `colonies`, `floaters`,
  `production`, `resourceTypes`, `plantsRemoved`, `party`, `chairman`, `partyLeader`, and the Moon and Underworld ones.
- `count`: the threshold, in the parameter's own units (oxygen %, temperature °C, venus %, number of oceans/tags/tiles).
- `max`: true means "at most `count`" (the window closes); false means "at least `count`".
- `all`: true counts every player's tiles or tags, not only the card owner's.

### Effect

Every key is optional. A **countable** is either a number or an object the engine evaluates at play time:
`{tag: "jovian"}`, `{tag: "earth", per: 2}`, `{cities: {}, all: true}`, `{colonies: {colonies: {}}}`,
`{resourcesHere: {}}`, `{floaters: {}}`, with `each` (multiply) and `per` (divide, round down), `all` (every
player), `others` (other players only).

| key | value | meaning |
|---|---|---|
| `production` | `{megacredits, steel, titanium, plants, energy, heat}`: countable each | production change; negative is a loss the player must be able to take |
| `stock` | same six keys, countable each | resources gained (negative: lost) |
| `standardResource` | `{count, same}` | gain `count` standard resources of the player's choice (`same`: all one type) |
| `tr` | countable | terraform rating steps |
| `global` | `{temperature?, oxygen?, venus?}` | steps raised on each track (each step is also +1 TR while the track is open) |
| `oceans` | number | ocean tiles placed (+1 TR each while oceans remain); `oceanOn` gives a placement restriction |
| `cities` | 1 | city tile placed; `cityOn` (placement type) or `citySpace` (a named off-board space such as Ganymede) |
| `greeneries` | 1 | greenery placed, which also raises oxygen a step; `greeneryOn` gives a placement restriction |
| `tile` | `{type, on, ...}` | special tile placed; `type` is the tile type name |
| `drawCards` | `{count, keep?, pay?, tag?, type?, resource?}` | draw `count`; with `keep`, look at `count` and keep `keep`; with `pay`, each kept card is bought; `tag`/`type`/`resource` filter what is drawn |
| `addResources` | `{count, to, type?, tag?, ...}`[] | card resources added. `to: "self"` puts them on this card (`type` is its `resourceType`); `to: "any"` on any card that holds `type` (or has `tag`) |
| `removeResources` | `{type, count, source}` | resources removed from any card; `source` is `self`, `opponents` or `all` |
| `decreaseAnyProduction` | `{type, count}` | lower any one player's production |
| `removeAnyPlants` | number | remove up to that many plants from any one player |
| `spend` | one of the six standard resources, `resourcesHere`, `resourceFromAnyCard`, `corruption`, `cards`; plus `canUseSteel`/`canUseTitanium` | cost paid before the rest of the effect happens (mostly on actions) |
| `lose` | `{production}` or `{stock}` | forgiving loss: takes what the player has, never blocks |
| `or` | Effect[] each with `title` | the player picks exactly one; `orAutoSelect` true when a lone legal option is taken without asking |
| `steelValue`, `titaniumValue` | 1 or -1 | change in what each steel/titanium is worth |
| `greeneryDiscount` | 1 | greeneries cost one plant less |
| `colonies` | `{buildColony?, addTradeFleet?, tradeDiscount?, tradeOffset?}` | colonies expansion |
| `turmoil`, `moon`, `underworld` | objects | those expansions, as the engine has them |
| `other` | object | any Behavior key the extractor does not know, verbatim. Empty today; non-empty after an engine update means the extractor needs a case. |

### victoryPoints

- number: flat VP.
- `{resourcesHere: {}, per: 2}`: 1 VP per 2 resources on the card (`each` multiplies, `per` divides, round down).
- `{tag: "jovian"}`: 1 VP per Jovian tag the owner has.
- `{cities: {}, all: true, per: 3}`, `{colonies: {colonies: {}}, all: true, per: 2}`: per tiles/colonies in play.
- `{oceans: {}, nextToThis: {}}`, `{cities: {}, nextToThis: {}}`: per tile adjacent to the card's own tile.
- `"special"`: computed by a hand-written `getVictoryPoints`; the card is `custom`.
- null: none.

## Worked examples

**1. Underground Detonations** (fully declarative, action only): "Spend 10 M€ to increase your heat production 2 steps."

```json
{"name": "Underground Detonations", "module": "base", "type": "active", "cost": 6, "tags": ["building"],
 "requirements": [], "victoryPoints": null, "resourceType": null,
 "onPlay": null,
 "action": {"spend": {"megacredits": 10}, "production": {"heat": 2}},
 "hasAction": true, "custom": false, "customLevel": "none", "hooks": [], "engineRefs": []}
```

Playing it does nothing (`onPlay: null`); each use of the action costs 10 M€ and gives +2 heat production.

**2. Birds** (fully declarative: requirement, attack on play, resource action, VP per resource):
"Requires 13% oxygen. Decrease any plant production 2 steps. Action: add an animal to this card. 1 VP per animal."

```json
{"name": "Birds", "module": "base", "type": "active", "cost": 10, "tags": ["animal"],
 "requirements": [{"type": "oxygen", "count": 13, "max": false, "all": false}],
 "victoryPoints": {"resourcesHere": {}}, "resourceType": "Animal",
 "onPlay": {"decreaseAnyProduction": {"type": "plants", "count": 2}},
 "action": {"addResources": [{"count": 1, "to": "self", "type": "Animal"}]},
 "hasAction": true, "custom": false, "customLevel": "none", "hooks": [], "engineRefs": []}
```

A solver can compute its end-game VP as (animals on it now) + (generations in which the action can still be
used), and knows the card is unplayable until oxygen reaches 13%.

**3. Mars University** (custom): "Effect: when you play a science tag, including this, you may discard a card
from hand to draw a card. 1 VP."

```json
{"name": "Mars University", "module": "corpera", "type": "active", "cost": 8, "tags": ["science", "building"],
 "requirements": [], "victoryPoints": 1, "resourceType": null,
 "onPlay": null, "action": null, "hasAction": false,
 "custom": true, "customLevel": "effect", "hooks": ["onCardPlayed", "onNonCardTagAdded", "onScienceTagAdded"],
 "engineRefs": [],
 "text": "Effect: When you play a science tag, including this, you may discard a card from hand to draw a card."}
```

Cost, tags and the flat VP are reliable; the trigger exists only in the class (`hooks` says where) and in
`text`. Treat `onPlay`/`action` of any `customLevel: "effect"` card as a lower bound on what the card does.
Hand ratings for these cards are in `references/card-overrides.json` next to the data file (see `scripts/value.js`).

Two more shapes worth seeing: Imported Nitrogen's `onPlay` is
`{"stock": {"plants": 4}, "tr": 1, "addResources": [{"type": "Microbe", "count": 3, "to": "any"}, {"type": "Animal", "count": 2, "to": "any"}]}`,
and Business Contacts' is `{"drawCards": {"count": 4, "keep": 2}}`.

## Counts (friends' modules: base, corpera, promo, venus, colonies, prelude, prelude2)

524 cards (410 project cards, 71 preludes, 43 corporations): 332 `none`, 7 `constraint`, 185 `effect`.
Project cards only: 290 `none`, 7 `constraint`, 113 `effect`.

## Caveats

- `custom` is detected mechanically: a method or field on the class beyond the generic base classes, a
  `victoryPoints: "special"`, or a mention of the card by name in engine code outside the card classes. It does
  not read the methods. A `constraint` card can therefore still surprise (a legality check can encode a cost).
- A card with no hooks whose only content is a flat VP or tags (Trans-Neptune Probe) is `none`, correctly.
- Passive blue-card effects (triggers, discounts written as methods) are never in `onPlay`/`action`; only
  `cardDiscount`, `steelValue`, `titaniumValue`, `greeneryDiscount`, `colonies.tradeDiscount/tradeOffset` and
  `globalParameterRequirementBonus` are declarative passives.
