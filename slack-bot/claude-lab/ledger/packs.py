# Engine pieces in the packs and purchases the seat saw (its transcripts), against their share of the deck, and
# how often it took them. python3 packs.py [games dir = ~/tm-claude-spike/lab/games] [card-effects.json]
import json,re,glob,collections,sys,os
GAMES=sys.argv[1] if len(sys.argv)>1 else os.path.expanduser('~/tm-claude-spike/lab/games')
EFFECTS=sys.argv[2] if len(sys.argv)>2 else os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','claude-skill','terraforming-mars','references','card-effects.json')
db=json.load(open(EFFECTS))
FR=['base','corpera','promo','venus','colonies','prelude','prelude2']
def cls(n):
  c=db.get(n); 
  if not c: return set()
  out=set()
  vp=c.get('victoryPoints')
  if isinstance(vp,dict) and 'resourcesHere' in vp: out.add('host')
  a=c.get('action') or {}
  if 'drawCards' in json.dumps(a): out.add('drawAction')
  if c.get('cardDiscount'): out.add('discount')
  if c.get('onPlay') and 'drawCards' in json.dumps(c['onPlay']): out.add('drawPlay')
  return out
deck=[n for n,c in db.items() if c.get('module') in FR and c.get('type') in ('automated','active','event')]
share={k:sum(k in cls(n) for n in deck)/len(deck) for k in ['host','drawAction','discount','drawPlay']}
tot=collections.Counter(); seen=collections.Counter(); taken=collections.Counter(); pk=0; tk=0
for f in sorted(glob.glob(os.path.join(GAMES,'*/logs/run-001.jsonl'))):
  ev=[]
  for l in open(f):
    try: o=json.loads(l)
    except: continue
    cs=(o.get('message') or {}).get('content')
    if not isinstance(cs,list): continue
    for c in cs:
      if c.get('type')=='tool_use': ev.append(('cmd',(c.get('input') or {}).get('command','')))
      if c.get('type')=='tool_result':
        t=c.get('content'); t=''.join(x.get('text','') for x in t) if isinstance(t,list) else str(t); ev.append(('res',t))
  keys=set()
  for k,(kind,t) in enumerate(ev):
    if kind!='res': continue
    for p in re.split(r'(?=root <card> "Select)',t):
      if not re.match(r'^root <card> "Select (a card to keep|card\(s\) to buy)',p): continue
      cards=re.findall(r'^\s+- (.+?) \$\d+',p,re.M)
      if not cards: continue
      key=(f,tuple(cards))
      if key in keys: continue
      keys.add(key)
      picked=[]
      for kk in range(k+1,len(ev)):
        if ev[kk][0]=='cmd':
          m=re.search(r' pick((?: "[^"]*")*)',ev[kk][1]); picked=re.findall(r'"([^"]*)"',m.group(1)) if m else []; break
      buy='to buy' in p.split('\n')[0]
      for c in cards:
        seen['cards']+=1
        for x in cls(c): seen[x]+=1
        if c in picked:
          taken['cards']+=1
          for x in cls(c): taken[x]+=1
print('deck share',{k:round(v,3) for k,v in share.items()})
print('cards seen in prompts',seen['cards'],'taken',taken['cards'])
for k in ['host','drawAction','discount','drawPlay']:
  print(k,'seen',seen[k],'share %.3f'%(seen[k]/seen['cards']),'taken',taken[k],'take rate %.2f'%(taken[k]/max(1,seen[k])),'vs all cards %.2f'%(taken['cards']/seen['cards']))
