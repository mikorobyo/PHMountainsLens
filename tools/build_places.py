"""Builds data/places.json (towns, barangays, landmarks for search). Usage: build_places.py SRC_DIR
SRC_DIR holds division, infrastructure, place and water .parquet (see fetch_overture.py) and ne/."""
import sys,os,json,re,unicodedata,collections,shapely,pyarrow.parquet as pq
from shapely.geometry import shape
S=sys.argv[1];OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','data','places.json')
ph=[shape(f['geometry']) for f in json.load(open(S+'/ne/ne_10m_admin_0_countries.json'))['features'] if f['properties']['ADM0_A3']=='PHL'][0].buffer(.05);shapely.prepare(ph)
R=lambda v:round(v,4)
fold=lambda s:re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFD',s.lower()).encode('ascii','ignore').decode()).strip()
def rows(f,**k):
    for r in pq.read_table(f'{S}/{f}.parquet',**k).to_pylist():
        g=shapely.from_wkb(r['geometry']);g=g if g.geom_type=='Point' else g.representative_point()
        if ph.contains(g):r['la'],r['lo'],r['name']=R(g.y),R(g.x),re.sub(r'\s+',' ',r['name']).strip();yield r
div=list(rows('division'));towns=[];ix={}
def path(r):return [(h['subtype'],h['name']) for h in (r['hierarchies'] or [[]])[0]]
def prov(p):
    c=[n for s,n in p if s=='county'];g=[n for s,n in p if s=='region'];return (c or g or [''])[0]
for r in div:
    if r['subtype']=='locality' and r['class'] in('city','town'):
        p=path(r);k=(r['name'],prov(p))
        if k in ix:continue
        ix[k]=len(towns);towns.append([r['name'],prov(p) if prov(p)!=r['name'] else '',r['la'],r['lo'],r['population'] or 0,int(r['class']=='city')])
tree=shapely.STRtree([shapely.Point(t[3],t[2]) for t in towns])
near=lambda la,lo:int(tree.nearest(shapely.Point(lo,la)))
brgy=[];seen=set()
for r in div:
    if not(r['subtype']=='locality' and r['class'] in('village','hamlet') or r['subtype'] in('neighborhood','macrohood')):continue
    p=path(r);t=next((ix[(n,prov(p))] for s,n in reversed(p[:-1]) if s=='locality' and (n,prov(p)) in ix),None)
    if t is None:t=near(r['la'],r['lo'])
    k=(fold(r['name']),t)
    if k in seen or k[0]==fold(towns[t][0]):continue
    seen.add(k);brgy.append([r['name'],t,r['la'],r['lo']])
# ---- landmarks. Place categories are noisy, so business-like names are dropped.
BAD=re.compile(r'resid|condo|tower|apart|hotel|\binn\b|hostel|restau|resto|cafe|coffee|\bbar\b|grill|store|shop|subdiv|village|homes?\b|estate|memorial park|heritage memorial|staycation|transient|homestay|rental|travel|tour|clinic|salon|spa\b|office|bakery|laundry|bldg|building|apartelle|lending|corp|\binc\b|parking|school|resort|villa|suites|lodge|\bbpo\b|branch|mart\b|atm\b|bank|eatery|catering|church of christ|unit\b|phase|block|\bstall|kiosk|pharmacy|gym\b|studio|wellness|food|trading|enterprise|service|supply|chapel|jollibee|mcdonald|starbucks',re.I)
CAT={'national_park':(.6,'Park'),'monument':(.6,'Landmark'),'park':(.8,'Park'),'public_plaza':(.7,'Plaza'),'beach':(.75,'Beach'),'mountain':(.75,'Viewpoint or peak'),'historic_site':(.8,'Landmark'),'museum':(.8,'Museum'),'shopping_mall':(.93,'Mall'),'airport':(.8,'Airport'),'college_university':(.95,'University or college'),'stadium_arena':(.9,'Stadium'),'waterfall':(.6,'Waterfall'),'lookout':(.6,'Viewpoint'),'scenic_viewpoint':(.6,'Viewpoint'),'castle':(.6,'Landmark'),'lighthouse':(.5,'Lighthouse'),'island':(.6,'Island'),'geographic_entities':(.8,'Landmark')}
INF={'viewpoint':'Viewpoint','observation':'Viewpoint','ferry_terminal':'Port','dam':'Dam','airport':'Airport','international_airport':'Airport','regional_airport':'Airport','municipal_airport':'Airport'}
cand=[(1.5,r['name'],INF[r['class']],r['la'],r['lo']) for r in rows('infrastructure') if r['class'] in INF]
cand+=[(1.4,r['name'],'Waterfall',r['la'],r['lo']) for r in rows('water') if r['class']=='waterfall']
KEY=re.compile(r'ruins|fort|shrine|church|basilica|cathedral|monument|falls|rock|hill|terraces|lighthouse|parola|cave|bridge|bantayog|dambana|memorial|heritage|ancestral|watchtower|marker|landing|obelisk|statue|cross|gate|intramuros|palace|plaza|park|capitol|city hall|view|lake|mount|mt',re.I)
MALL=re.compile(r'^(sm|robinsons|ayala|gaisano|trinoma|greenbelt|glorietta|festival|vista mall|kcc|abreeza|nccc)\b',re.I)
cols=['name','basic_category','confidence','geometry']
import pyarrow.compute as pc
tb=pq.read_table(S+'/place.parquet',columns=cols);tb=tb.filter(pc.is_in(tb['basic_category'],value_set=__import__('pyarrow').array(list(CAT))));pq.write_table(tb,S+'/place_sel.parquet')
for r in rows('place_sel'):
    m,l=CAT[r['basic_category']]
    if l=='Mall' and MALL.search(r['name']):m=.75
    if r['confidence']>=m and not BAD.search(r['name']) and 3<len(r['name'])<60 and l!='Island' and (r['basic_category']!='historic_site' or KEY.search(r['name'])):cand.append((r['confidence'],r['name'],l,r['la'],r['lo']))
# A pin far from the town or big peak in its own name is misplaced.
where=collections.defaultdict(list)
for t in towns:
    if len(t[0])>4:where[fold(t[0])].append((t[2],t[3],.25))
for p in json.load(open(os.path.join(os.path.dirname(OUT),'peaks.json'))):
    k=re.sub(r'^mount ','',fold(p[0]))
    if p[3]>1200 and len(k)>4:where[k].append((p[1],p[2],.6))
one=[k for k in where if len(where[k])<3]
def misplaced(n,la,lo):
    n=' '+fold(n)+' ';return any(' '+k+' ' in n and all(abs(la-a)>d or abs(lo-b)>d for a,b,d in where[k]) for k in one)
n0=len(cand);cand=[c for c in cand if not misplaced(c[1],c[3],c[4])];print('misplaced dropped',n0-len(cand))
cand.sort(key=lambda c:-c[0]);lm=[];kept=collections.defaultdict(list);kinds=sorted({c[2] for c in cand})
for c,n,l,la,lo in cand:
    # "Cagsawa Ruins, Albay" and "Cagsawa Ruins" nearby are one place
    k=fold(re.split(r',| - | \(',n)[0])
    if not k or any(abs(la-a)<.03 and abs(lo-b)<.03 for a,b in kept[k]):continue
    kept[k].append((la,lo));n=re.split(r', | - ',n)[0] if len(re.split(r', | - ',n)[0])>4 else n;lm.append([n,kinds.index(l),near(la,lo),la,lo])
json.dump({'towns':towns,'brgy':brgy,'kinds':kinds,'marks':lm},open(OUT,'w'),separators=(',',':'),ensure_ascii=False)
print('towns',len(towns),'barangays and districts',len(brgy),'landmarks',len(lm),collections.Counter(kinds[x[1]] for x in lm).most_common(),os.path.getsize(OUT)//1024,'KB')
