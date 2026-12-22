// Steers one seat on the local server to its action menu: answers every other prompt with the first legal
// choice (buying up to `buy` cards at setup/research), then writes the player view to <out>.
// Usage: node steer.mjs <base> <playerId> <out.json> [buy]
import fs from 'fs';
const [base, id, out, buyArg] = process.argv.slice(2);
const buy = Number(buyArg ?? 6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const title = (o) => (typeof o.title === 'string' ? o.title : o.title?.message ?? '');
const ZERO = {megacredits: 0, heat: 0, steel: 0, titanium: 0, plants: 0, microbes: 0, floaters: 0, lunaArchivesScience: 0,
  spireScience: 0, seeds: 0, auroraiData: 0, graphene: 0, kuiperAsteroids: 0};
function answer(wf) {
  switch (wf.type) {
    case 'or': { const i = Math.max(0, wf.options.findIndex((o) => o.type !== 'projectCard' && o.type !== 'payment')); return {type: 'or', index: i, response: answer(wf.options[i])}; }
    case 'and': return {type: 'and', responses: wf.options.map(answer)};
    case 'initialCards': return {type: 'initialCards', responses: wf.options.map(answer)};
    case 'card': { const n = /buy|keep/i.test(title(wf)) ? Math.min(buy, wf.max) : wf.min; return {type: 'card', cards: wf.cards.filter((c) => !c.isDisabled).slice(0, Math.max(wf.min, n)).map((c) => c.name)}; }
    case 'space': return {type: 'space', spaceId: wf.spaces[0]};
    case 'option': return {type: 'option'};
    case 'amount': return {type: 'amount', amount: wf.min ?? 0};
    case 'player': return {type: 'player', player: wf.players[0]};
    case 'colony': return {type: 'colony', colonyName: wf.coloniesModel[0].name};
    case 'payment': return {type: 'payment', payment: {...ZERO, megacredits: wf.amount}};
    case 'resource': return {type: 'resource', resource: wf.include[0]};
    case 'resources': return {type: 'resources', units: {megacredits: wf.count, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}};
    case 'productionToLose': return {type: 'productionToLose', units: {megacredits: wf.payProduction.cost, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}};
    default: throw new Error(`no rule for a <${wf.type}> prompt`);
  }
}
for (let n = 0; n < 200; n++) {
  const v = await (await fetch(`${base}/api/player?id=${id}`)).json();
  const wf = v.waitingFor;
  if (wf && wf.type === 'or' && /take your (first|next) action/i.test(title(wf))) { fs.writeFileSync(out, JSON.stringify(v)); console.log('menu reached: gen', v.game.generation, v.game.phase); process.exit(0); }
  if (wf) {
    const r = await fetch(`${base}/player/input?id=${id}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({requestId: v.requestId, ...answer(wf)})});
    if (!r.ok) console.log('rejected:', r.status, (await r.text()).slice(0, 200), 'on', wf.type, title(wf));
  } else await sleep(700);
}
console.log('gave up');
