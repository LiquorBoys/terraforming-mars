// A stand-in opponent for testing: answers every prompt with the first legal choice and passes
// whenever it may. It plays no cards beyond what the game forces (corporation, preludes).
// Usage: node dummy.mjs <base url> <player id>
const [base, id] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const title = (o) => (typeof o.title === 'string' ? o.title : o.title?.message ?? '');
const ZERO = {megaCredits: 0, heat: 0, steel: 0, titanium: 0, plants: 0, microbes: 0, floaters: 0, lunaArchivesScience: 0,
  spireScience: 0, seeds: 0, auroraiData: 0, graphene: 0, kuiperAsteroids: 0};

function answer(wf) {
  switch (wf.type) {
    case 'or': {
      let i = wf.options.findIndex((o) => o.type === 'option' && /^pass/i.test(title(o)));
      if (i < 0) i = wf.options.findIndex((o) => o.type === 'option');
      if (i < 0) i = wf.options.findIndex((o) => o.type !== 'projectCard' && o.type !== 'payment');
      if (i < 0) i = 0;
      return {type: 'or', index: i, response: answer(wf.options[i])};
    }
    case 'and': return {type: 'and', responses: wf.options.map(answer)};
    case 'initialCards': return {type: 'initialCards', responses: wf.options.map(answer)};
    case 'card': return {type: 'card', cards: wf.cards.filter((c) => !c.isDisabled).slice(0, wf.min).map((c) => c.name)};
    case 'space': return {type: 'space', spaceId: wf.spaces[0]};
    case 'option': return {type: 'option'};
    case 'amount': return {type: 'amount', amount: wf.min ?? 0};
    case 'player': return {type: 'player', player: wf.players[0]};
    case 'colony': return {type: 'colony', colonyName: wf.coloniesModel[0].name};
    case 'payment': return {type: 'payment', payment: {...ZERO, megaCredits: wf.amount}};
    case 'party': return {type: 'party', partyName: wf.parties[0]};
    case 'delegate': return {type: 'delegate', player: wf.players[0]};
    case 'resource': return {type: 'resource', resource: wf.include[0]};
    case 'resources': return {type: 'resources', units: {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}};
    default: throw new Error(`no rule for a <${wf.type}> prompt`);
  }
}

let lastError = '';
for (let once = 0; once < 1; once++) {
  try {
    const v = await (await fetch(`${base}/api/player?id=${id}`)).json();
    if (v.game?.phase === "end") break;
    if (process.env.STOP_AT_GEN && v.game.generation >= Number(process.env.STOP_AT_GEN)) { console.log("stopped at gen", v.game.generation, v.game.phase); break; }
    if (v.waitingFor) {
      const r = await fetch(`${base}/player/input?id=${id}`, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({requestId: v.requestId, ...answer(v.waitingFor)})});
      if (!r.ok) { const e = `${r.status} ${(await r.text()).slice(0, 120)} on <${v.waitingFor.type}> "${title(v.waitingFor)}"`; if (e !== lastError) console.log('rejected:', e); lastError = e; }
    }
  } catch (e) { if (String(e.message) !== lastError) console.log('error:', e.message); lastError = String(e.message); }
  
}
