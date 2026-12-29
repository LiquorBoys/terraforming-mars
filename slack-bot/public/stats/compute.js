// Everything the stats page shows is computed here, in the browser, from games.json in the league
// data repository (see claude-runner/league.mjs for the shape of an entry). Adding a statistic
// means adding it here and drawing it in stats.js; it then applies to every game ever recorded.

export const START_RATING = 1500;
export const K = 32;
/** A corporation with fewer plays than this is shown, but marked as too thin to mean anything. */
export const THIN_PLAYS = 5;
/** Pseudo-plays at "exactly as expected" mixed into each corporation's score, so one lucky game does not top the table. */
export const SHRINK = 5;

const expected = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400));
/** 1 if a finished ahead of b, 0.5 if level, 0 if behind. */
const outcome = (a, b) => (a.rank < b.rank ? 1 : a.rank > b.rank ? 0 : 0.5);

export function displayName(p) {
  if (p.claudeModel) return `Claude (${p.claudeModel[0].toUpperCase()}${p.claudeModel.slice(1)})`;
  return p.name;
}

/**
 * Elo over every pair of players in a game: each player's result against each opponent is
 * compared with what their ratings predicted, and the average surprise moves the rating by up
 * to K. `surprise` is that average, between -1 and 1: positive means they did better than
 * their rating said they would.
 */
export function rateGame(players, ratingOf) {
  const n = players.length;
  return players.map((p) => {
    if (n < 2) return {key: p.key, before: ratingOf(p.key), surprise: 0, delta: 0};
    let sum = 0;
    for (const o of players) if (o !== p) sum += outcome(p, o) - expected(ratingOf(p.key), ratingOf(o.key));
    const surprise = sum / (n - 1);
    return {key: p.key, before: ratingOf(p.key), surprise, delta: K * surprise};
  });
}

/**
 * Achievements. Each has a test over one player's line in one game's record; `needs` on a card
 * means it only counts toward a set when that expansion was in the game.
 */
const EVERY_CARD_CHEAPER = [{card: 'Research Outpost'}, {card: 'Earth Catapult'}, {card: 'Anti-Gravity Technology'},
  {card: 'Sky Docks', needs: 'colonies'}, {card: 'Moon Tether', needs: 'moon'}, {card: 'Friends in High Places', needs: 'underworld'}];
const METAL_WORTH_MORE = [{card: 'Advanced Alloys'}, {card: 'Rego Plastics', needs: 'promo'}, {card: 'Mercurian Alloys', needs: 'promo'},
  {card: 'Lunar Steel', needs: 'moon'}];
const ownsAll = (set, p, g) => {
  const wanted = set.filter((c) => !c.needs || (g.expansions ?? []).includes(c.needs)).map((c) => c.card);
  return Array.isArray(p.cards) && wanted.every((c) => p.cards.includes(c));
};
/** Funded all three awards and came last in every one: level on the lowest score, and not also level on the highest. */
const fundedAllAndLostAll = (p, g) => {
  const awards = g.awards ?? [];
  if (awards.length < 3 || awards.some((a) => a.fundedBy !== p.color)) return false;
  return awards.every((a) => {
    const scores = (a.scores ?? []).map((s) => s.score);
    const mine = a.scores?.find((s) => s.color === p.color)?.score;
    return mine !== undefined && mine === Math.min(...scores) && mine < Math.max(...scores);
  });
};

export const ACHIEVEMENTS = [
  {id: 'tycoon', name: 'Tycoon', text: 'End a game with M€ production of 50 or more.',
    earned: (p) => (p.megacreditProduction ?? 0) >= 50},
  {id: 'bulk-buyer', name: 'Bulk buyer', text: 'Own every card that makes all cards cheaper: Research Outpost, Earth Catapult, Anti-Gravity Technology and Sky Docks.',
    earned: (p, g) => ownsAll(EVERY_CARD_CHEAPER, p, g)},
  {id: 'metallurgist', name: 'Metallurgist', text: 'Own every card that makes steel or titanium worth more: Advanced Alloys, Rego Plastics and Mercurian Alloys.',
    earned: (p, g) => ownsAll(METAL_WORTH_MORE, p, g)},
  {id: 'benefactor', name: 'Benefactor', text: 'Fund all three awards and come last in every one of them.', earned: fundedAllAndLostAll},
  {id: 'conglomerate', name: 'Conglomerate', text: 'Merge twice in one game (Merger, then Double Down on it) and run three corporations.',
    earned: (p, g) => (p.corps ?? []).length >= (g.options?.twoCorps ? 4 : 3)},
  {id: 'free-rider', name: 'Free rider', text: 'Win a game without raising temperature, oxygen, oceans or Venus a single step.',
    earned: (p, g) => p.rank === 1 && g.players.length > 1 && p.globalSteps !== undefined && Object.values(p.globalSteps).every((n) => n === 0)},
  {id: 'fence-builder', name: 'Fence builder', text: "Place the tile that leaves someone else's Mars Nomads with nowhere to go.",
    earned: (p, g) => g.nomads?.boxedIn === true && g.nomads.sealedBy === p.color && g.nomads.owner !== p.color},
];

/** Who topped an award, as the game scores it: everyone level on the highest score. */
function awardWinners(award) {
  const top = Math.max(...award.scores.map((s) => s.score));
  return award.scores.filter((s) => s.score === top).map((s) => s.color);
}

/**
 * Where a valuation model and the league's own results disagree most about a card. Only cards the league has
 * played at least `minPlays` times and the model prices are compared. Each card gets its rank among those,
 * once by the model's mid-game net worth and once by the league's against-expectation score, both as a
 * fraction from 0 (lowest) to 1 (highest); `gap` is model minus league. `modelHigher` lists the cards the model
 * rates well above how their players did, `leagueHigher` the reverse, each with the largest gap first.
 */
export function disagreements(leagueCards, modelCards, minPlays = THIN_PLAYS) {
  const model = new Map((modelCards ?? []).map((c) => [c.name, c]));
  const both = leagueCards.filter((c) => c.plays >= minPlays && model.get(c.name)?.middle).map((c) => ({name: c.name, plays: c.plays, score: c.score, net: model.get(c.name).middle.net}));
  if (both.length < 2) return {compared: both.length, modelHigher: [], leagueHigher: []};
  const fraction = (key) => {
    const order = [...both].sort((a, b) => a[key] - b[key] || a.name.localeCompare(b.name));
    return new Map(order.map((c, i) => [c.name, i / (order.length - 1)]));
  };
  const byNet = fraction('net'), byScore = fraction('score');
  const rows = both.map((c) => ({...c, gap: byNet.get(c.name) - byScore.get(c.name)}));
  return {
    compared: both.length,
    modelHigher: rows.filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap || a.name.localeCompare(b.name)),
    leagueHigher: rows.filter((r) => r.gap < 0).sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name)),
  };
}

/**
 * The league as shown without the players whose keys are in `keys`: they leave the list of players and the
 * holders of achievements. `hidden` records the keys. The games keep everyone who sat in them, and nobody
 * else's rating changes: those games were played.
 */
export function withoutPlayers(league, keys) {
  const gone = new Set(keys);
  return {
    ...league,
    hidden: [...gone],
    players: league.players.filter((p) => !gone.has(p.key)),
    achievements: (league.achievements ?? []).map((a) => ({...a, holders: a.holders.filter((h) => !gone.has(h.key))})),
  };
}

/**
 * Cards by the points they held at the end of the league's games, from the model file's league half (one entry
 * per card with `league: {plays, vp, vpMax, gen, modelVp}`). Only cards played at least `minPlays` times count.
 * `most` lists the cards that scored anything, most points a play first. `over` and `under` list the cards whose
 * points differ from what the model expects for a neutral player at the same timings (`gap` = league minus
 * model), widest first; cards with a fixed printed score never differ and are left out. `compared` is how many
 * cards had both figures.
 */
export function cardPoints(modelCards, minPlays = 3) {
  const rows = (modelCards ?? []).filter((c) => c.league && c.league.plays >= minPlays).map((c) => ({
    name: c.name, plays: c.league.plays, vp: c.league.vp, best: c.league.vpMax, gen: c.league.gen, modelVp: c.league.modelVp ?? null,
    gap: c.league.modelVp === null || c.league.modelVp === undefined || c.vpBasis === 'printed' || c.vpBasis === 'none' ? null : Math.round((c.league.vp - c.league.modelVp) * 10) / 10,
  }));
  const byName = (a, b) => a.name.localeCompare(b.name);
  const compared = rows.filter((r) => r.gap !== null);
  return {
    compared: compared.length,
    most: rows.filter((r) => r.vp > 0).sort((a, b) => b.vp - a.vp || byName(a, b)),
    over: compared.filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap || byName(a, b)),
    under: compared.filter((r) => r.gap < 0).sort((a, b) => a.gap - b.gap || byName(a, b)),
  };
}

/**
 * Cards by what they returned in the league's games against what the model predicted at the moment each was
 * played, in M€ (`league: {plays, real, pred, lowerBound}`), for cards played at least `minPlays` times. `gap` is
 * realized minus predicted. `more` lists the cards that returned more, widest first; `less` the ones that
 * returned less, leaving out cards whose realized figure is only a lower bound (hand-rated cards: the log
 * cannot show everything they did).
 */
export function cardReturns(modelCards, minPlays = 3) {
  const rows = (modelCards ?? []).filter((c) => c.league && c.league.plays >= minPlays && typeof c.league.real === 'number' && typeof c.league.pred === 'number')
    .map((c) => ({name: c.name, plays: c.league.plays, real: c.league.real, pred: c.league.pred, lowerBound: !!c.league.lowerBound, gap: Math.round((c.league.real - c.league.pred) * 10) / 10}));
  const byName = (a, b) => a.name.localeCompare(b.name);
  return {
    compared: rows.length,
    more: rows.filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap || byName(a, b)),
    less: rows.filter((r) => r.gap < 0 && !r.lowerBound).sort((a, b) => a.gap - b.gap || byName(a, b)),
  };
}

export function computeLeague(games) {
  const sorted = [...games].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const players = new Map();
  const corps = new Map();
  const cards = new Map(); // every non-corporation card anyone had in play at the end of a game
  const earned = new Map(ACHIEVEMENTS.map((a) => [a.id, new Map()])); // achievement -> player key -> {count, lastGame}
  const person = (p) => {
    if (!players.has(p.key)) {
      players.set(p.key, {
        key: p.key, name: displayName(p), claudeModel: p.claudeModel ?? null,
        rating: START_RATING, lastDelta: 0, games: 0, wins: 0, history: [],
        unspentTotal: 0, unspentMax: 0, unspentMaxGame: null,
        awardsFunded: 0, awardsGifted: 0, clockMs: 0, clockActions: 0,
        colorCounts: new Map(), lastColor: null,
      });
    }
    const s = players.get(p.key);
    s.name = displayName(p); // the most recent name wins
    return s;
  };

  const rated = sorted.map((g, index) => {
    const rows = rateGame(g.players, (key) => players.get(key)?.rating ?? START_RATING);
    const out = g.players.map((p, i) => {
      const s = person(p);
      const r = rows[i];
      s.rating = r.before + r.delta;
      s.lastDelta = r.delta;
      s.games += 1;
      if (p.color) { s.colorCounts.set(p.color, (s.colorCounts.get(p.color) ?? 0) + 1); s.lastColor = p.color; }
      if (p.rank === 1) s.wins += 1;
      s.history.push({game: index + 1, gameId: g.id, date: g.createdAt, rating: s.rating, delta: r.delta});

      // Stock left when the last generation ended. The record is taken after the final production
      // phase, so one round of production is taken back off; that income was never theirs to spend.
      const left = (stock, production) => Math.max(0, (stock ?? 0) - Math.max(0, production ?? 0));
      const unspent = left(p.steel, p.steelProduction) * (p.steelValue ?? 2) + left(p.titanium, p.titaniumProduction) * (p.titaniumValue ?? 3);
      s.unspentTotal += unspent;
      if (unspent > s.unspentMax) { s.unspentMax = unspent; s.unspentMaxGame = g.name; }
      if (typeof p.clockMs === 'number' && p.actions > 0) { s.clockMs += p.clockMs; s.clockActions += p.actions; }

      for (const a of ACHIEVEMENTS) {
        if (!a.earned(p, g)) continue;
        const who = earned.get(a.id);
        who.set(p.key, {count: (who.get(p.key)?.count ?? 0) + 1, lastGame: g.name, lastDate: g.createdAt});
      }

      for (const name of p.cards ?? []) {
        if ((p.corps ?? []).includes(name)) continue;
        if (!cards.has(name)) cards.set(name, {name, plays: 0, wins: 0, rankSum: 0, surpriseSum: 0, people: new Set()});
        const c = cards.get(name);
        c.plays += 1; c.rankSum += p.rank; c.surpriseSum += r.surprise; c.people.add(p.key);
        if (p.rank === 1) c.wins += 1;
      }
      for (const corp of p.corps ?? []) {
        if (!corps.has(corp)) corps.set(corp, {name: corp, plays: 0, wins: 0, rankSum: 0, surpriseSum: 0});
        const c = corps.get(corp);
        c.plays += 1; c.rankSum += p.rank; c.surpriseSum += r.surprise;
        if (p.rank === 1) c.wins += 1;
      }
      return {...p, displayName: s.name, ratingBefore: r.before, ratingDelta: r.delta};
    });

    for (const award of g.awards ?? []) {
      const funder = g.players.find((p) => p.color === award.fundedBy);
      if (!funder || !award.scores?.length) continue;
      const s = players.get(funder.key);
      s.awardsFunded += 1;
      if (!awardWinners(award).includes(award.fundedBy)) s.awardsGifted += 1;
    }
    return {...g, index: index + 1, players: out.sort((a, b) => a.rank - b.rank)};
  });

  const people = [...players.values()].map(({colorCounts, lastColor, ...s}) => ({
    ...s,
    // The colour they usually play: the one they have had most often, the most recent of those on a tie.
    color: [...colorCounts].reduce((best, [color, n]) => (!best || n > best[1] || (n === best[1] && color === lastColor) ? [color, n] : best), null)?.[0] ?? null,
    unspentAvg: s.games ? s.unspentTotal / s.games : 0,
    secondsPerAction: s.clockActions ? s.clockMs / 1000 / s.clockActions : null,
  })).sort((a, b) => b.rating - a.rating);

  const corporations = [...corps.values()].map((c) => ({
    ...c,
    avgRank: c.rankSum / c.plays,
    // Average surprise, pulled toward zero by SHRINK pseudo-plays.
    score: c.surpriseSum / (c.plays + SHRINK),
    thin: c.plays < THIN_PLAYS,
  })).sort((a, b) => b.score - a.score || b.plays - a.plays);

  // Same measure as the corporations: how much better than their rating predicted the people who played the
  // card did, pulled toward zero by SHRINK pseudo-plays. It says who plays a card as much as what the card does.
  const playedCards = [...cards.values()].map((c) => ({
    name: c.name, plays: c.plays, wins: c.wins, people: c.people.size,
    avgRank: c.rankSum / c.plays, rawSurprise: c.surpriseSum / c.plays,
    score: c.surpriseSum / (c.plays + SHRINK), thin: c.plays < THIN_PLAYS,
  })).sort((a, b) => b.plays - a.plays || b.score - a.score || a.name.localeCompare(b.name));

  const achievements = ACHIEVEMENTS.map(({id, name, text}) => ({
    id, name, text,
    holders: [...earned.get(id)].map(([key, v]) => ({key, name: players.get(key).name, ...v})).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  }));

  return {games: rated, players: people, corporations, achievements, cards: playedCards};
}
