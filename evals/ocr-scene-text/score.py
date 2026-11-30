import collections,json,math,re,statistics,sys,time
from pathlib import Path
frames=[json.loads(l) for l in Path(sys.argv[1]).read_text(encoding='utf-8').splitlines() if l.strip()]

def norm(s): return ' '.join(re.findall(r"[a-z0-9]+(?:'[a-z]+)?",s.lower()))
def has(w,s): return f' {norm(w)} ' in f' {norm(s)} '
def sat(ground,txt): return bool(ground) and all(has(g,txt) for g in ground)
def pct(v,p):return sorted(v)[math.ceil(p*len(v))-1] if v else None
def visible(o,ids):return '\n'.join(o['result']['lines'][i] for i in ids)
def soft(o,ids):
  # Conservative: compare only against a simultaneously admitted central cluster.
  # No hard exclusion for solitary / relocated lines, no hard character thresholds.
  b=o['result']['boxes']; w,h=o['w'],o['h']
  cx=lambda i:(b[i]['x']+b[i]['width']/2)/w
  cy=lambda i:(b[i]['y']+b[i]['height']/2)/h
  anchored=[i for i in ids if abs(cx(i)-.5)<=.19 and abs(cy(i)-.55)<=.17]
  if not anchored:return ids
  shortlist=[]
  for i in ids:
    if i in anchored: shortlist.append(i);continue
    side=abs(cx(i)-.5)>.26 and all(abs(cx(i)-cx(j))>.20 for j in anchored)
    remote_lon=all(abs(cy(i)-cy(j))*h>max(40,1.42*max(b[i]['height'],b[j]['height'])) for j in anchored)
    if side or remote_lon:continue
    shortlist.append(i)
  return shortlist

modes=['raw','current','soft','persistentShadow','tight']
seen={}
by={m:{} for m in modes}
examples=collections.defaultdict(list)
for f in frames:
  sid=f['scene_id']; raw=f['obs']['wide']; tight=f['obs']['tight']
  st=time.perf_counter()
  ids=raw['admitted']
  si=soft(raw,ids)
  # Record the exact text and stable position only for geometrically separate
  # competitors. Never remove a lone line; require repeated coexistence with
  # distinct confirmed central captions first.
  bb=raw['result']['boxes']
  line=raw['result']['lines']
  c=[i for i in si if abs((bb[i]['x']+bb[i]['width']/2)/raw['w']-.5)<=.19 and abs((bb[i]['y']+bb[i]['height']/2)/raw['h']-.55)<=.17]
  anchor=norm(visible(raw,c))
  persistent=[]
  for i in ids:
    if i in si or not c or not norm(line[i]): persistent.append(i);continue
    key=(sid,norm(line[i]))
    x,y=bb[i]['x']+bb[i]['width']/2,bb[i]['y']+bb[i]['height']/2
    old=seen.get(key)
    stime,prev,ox,oy,anchors=(f['t_ms'],f['t_ms'],x,y,set()) if old is None else old
    if f['t_ms']-prev>500 or abs(x-ox)>32 or abs(y-oy)>18:
      stime,ox,oy,anchors=f['t_ms'],x,y,set()
    anchors=anchors | {anchor}
    seen[key]=(stime,f['t_ms'],ox,oy,anchors)
    if len(anchors)<2 or f['t_ms']-stime<1250:persistent.append(i)
  soft_cost=(time.perf_counter()-st)*1e6
  for m,o,ii in [('raw',raw,list(range(len(raw['result']['lines'])))),('current',raw,raw['admitted']),('soft',raw,si),('persistentShadow',raw,persistent),('tight',tight,tight['admitted'])]:
    text=visible(o,ii); scene=f['scene']; cue=f['cue']
    d=by[m].setdefault(sid,dict(cues={},dirty=0,dirtyWithCaption=0,dirtyWithoutCaption=0,blankAny=0,legitFrames=0,fullCaptionFrames=0,negativeFrames=0,ocrMs=[],addedUs=[],sceneStrings=set()))
    d['ocrMs'].append(o['ms'])
    if m=='soft':d['addedUs'].append(soft_cost)
    sc=bool(scene and has(scene,text))
    d['negativeFrames']+=bool(scene)
    d['dirty']+=sc;d['dirtyWithCaption']+=bool(sc and cue);d['dirtyWithoutCaption']+=bool(sc and not cue)
    if sc:d['sceneStrings'].add(scene)
    d['blankAny']+=bool(not cue and text)
    hit=sat(f['lines'],text)
    if cue:
      d['legitFrames']+=1;d['fullCaptionFrames']+=hit
      q=d['cues'].setdefault(cue,dict(foundAt=None,start=f['t_ms'],expected=f['lines'],dirty=False,seen=[]))
      q['dirty']|=sc
      if text not in q['seen'] and len(q['seen'])<6:q['seen'].append(text)
      if hit and q['foundAt'] is None:q['foundAt']=f['t_ms']-q['start']
for m,ss in by.items():
  for sid,d in ss.items():
    d['ocrMedianMs']=round(statistics.median(d.pop('ocrMs')),1)
    a=d.pop('addedUs')
    if a:d['softFilterP95Us']=round(pct(a,.95),2)
    d['sceneStrings']=sorted(d['sceneStrings'])
    d['hitCount']=sum(x['foundAt'] is not None for x in d['cues'].values())
    d['cleanHitCount']=sum(x['foundAt'] is not None and not x['dirty'] for x in d['cues'].values())
    d['cueCount']=len(d['cues'])
  total={k:sum(d[k] for d in ss.values()) for k in ['hitCount','cleanHitCount','cueCount','dirty','dirtyWithCaption','dirtyWithoutCaption','blankAny','legitFrames','fullCaptionFrames','negativeFrames']}
  delay=[x['foundAt'] for d in ss.values() for x in d['cues'].values() if x['foundAt'] is not None]
  total.update(firstDelayP50=statistics.median(delay) if delay else None,firstDelayP95=pct(delay,.95))
  print(m,total)
  for sid,d in ss.items():
    print(' ',sid,'cue',d['hitCount'],d['cueCount'],'noise frames',d['dirty'], 'no sub',d['dirtyWithoutCaption'],'with sub',d['dirtyWithCaption'],'misses',{i:q['seen'] for i,q in d['cues'].items() if q['foundAt'] is None},'noise',d['sceneStrings'])
  ss['TOTAL']=total
Path(sys.argv[2]).write_text(json.dumps(by,indent=2))

