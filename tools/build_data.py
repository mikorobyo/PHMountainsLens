"""Builds data/*.json and tiles/ from downloaded sources. Usage: build_data.py SRC_DIR
SRC_DIR holds water.parquet, land.parquet (Overture base theme extracts), ne/*.json, phl/repo."""
import sys,os,json,math,io,re,collections,urllib.request
import numpy as np,shapely,pyarrow.parquet as pq
from concurrent.futures import ThreadPoolExecutor,ProcessPoolExecutor
from PIL import Image,ImageDraw
from shapely.geometry import shape,Point,Polygon,box
from shapely.ops import linemerge,unary_union
S=sys.argv[1];OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..')
W,E,SO,NO=116.4,127.2,4.3,21.4
def px(la,lo,z):
    n=2**z*256;r=math.radians(la);return (lo+180)/360*n,(1-math.asinh(math.tan(r))/math.pi)/2*n
# ---- terrain: R,G = metres, B = 1 for sea, 2 for lake
T={}
def get(t):
    p=f'{S}/raw/{t[0]}_{t[1]}.png'
    if not os.path.exists(p):
        d=urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/{t[0]}/{t[1]}.png',timeout=60).read();open(p,'wb').write(d)
    a=np.asarray(Image.open(p).convert('RGB')).astype(np.float32);return t,a[...,0]*256+a[...,1]+a[...,2]/256-32768
os.makedirs(S+'/raw',exist_ok=True)
x0,y0=px(NO,W,10);x1,y1=px(SO,E,10);x0,y0,x1,y1=[int(v//256) for v in(x0,y0,x1,y1)]
x0-=x0%2;y0-=y0%2;x1|=1;y1|=1
with ThreadPoolExecutor(32) as ex:
    for t,a in ex.map(get,[(x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]):T[t]=a
# ---- sea mask from ocean outlines (elevation alone would flood low ground such as Manila)
OC=[shapely.from_wkb(r['geometry']) for r in pq.read_table(S+'/ocean.parquet').to_pylist()];OT=shapely.STRtree(OC)
def ll(x,y):n=2**10;return x/n*360-180,math.degrees(math.atan(math.sinh(math.pi*(1-2*y/n))))
LK=[g for g in(shapely.from_wkb(r['geometry']) for r in pq.read_table(S+'/water.parquet').to_pylist() if r['class'] in('lake','water','reservoir','lagoon')) if 'Polygon' in g.geom_type and g.area*12000>.3];LT=shapely.STRtree(LK)
def mask(t,OC,OT):
    x,y=t;w,n=ll(x,y);e,s=ll(x+1,y+1);p=.003;m=np.zeros((256,256),bool)
    for i in OT.query(box(w,s,e,n)):
        g=shapely.clip_by_rect(OC[i],w-p,s-p,e+p,n+p);im=Image.new('1',(256,256));d=ImageDraw.Draw(im)
        for q in getattr(g,'geoms',[g]):
            if q.geom_type!='Polygon' or q.is_empty:continue
            for k,rg in enumerate([q.exterior,*q.interiors]):
                c=np.asarray(rg.coords);X=(c[:,0]+180)/360*1024-x;Y=(1-np.arcsinh(np.tan(np.radians(c[:,1])))/math.pi)/2*1024-y
                d.polygon(list(zip((X*256-.5).tolist(),(Y*256-.5).tolist())),fill=0 if k else 1)
        m|=np.asarray(im)
    return m
def save(z,x,y,h,sea,lake):
    if sea.all():return None
    h=np.where(sea,0,h)
    h=np.clip(np.rint(h),0,65535).astype(np.uint16);im=np.dstack([h>>8,h&255,np.where(sea,1,np.where(lake,2,0)).astype(np.uint16)]).astype(np.uint8)
    os.makedirs(f'{OUT}/tiles/{z}',exist_ok=True);Image.fromarray(im).save(f'{OUT}/tiles/{z}/{x}_{y}.png',optimize=True);return f'{x}_{y}'
man={'10':[],'9':[]}
def one(t):m=mask(t,OC,OT);l=mask(t,LK,LT);return t,m,l,save(10,*t,T[t],m,l)
M={};L={}
with ProcessPoolExecutor() as ex: # forked, so workers share T and OC
    for t,m,l,k in ex.map(one,list(T),chunksize=8):
        M[t]=m;L[t]=l
        if k:man['10'].append(k)
for t in T:T[t]=np.where(M[t],0,np.maximum(T[t],0))
for x in range(x0,x1+1,2):
    for y in range(y0,y1+1,2):
        b=np.block([[T[x,y],T[x+1,y]],[T[x,y+1],T[x+1,y+1]]]);
        q=b.reshape(256,2,256,2);f=lambda A:np.block([[A[x,y],A[x+1,y]],[A[x,y+1],A[x+1,y+1]]]).reshape(256,2,256,2).mean((1,3))>.5;s=f(M);k=save(9,x//2,y//2,q.mean((1,3)),s,f(L))
        if k:man['9'].append(k)
json.dump(man,open(f'{OUT}/tiles/index.json','w'),separators=(',',':'))
def dem(la,lo,r=0,f=np.max):
    x,y=px(la,lo,10);t=(int(x//256),int(y//256))
    if t not in T:return 0
    i,j=int(y%256),int(x%256);return float(f(T[t][max(0,i-r):i+r+1,max(0,j-r):j+r+1]))
# ---- area of interest
ph=[shape(f['geometry']) for f in json.load(open(S+'/ne/ne_10m_admin_0_countries.json'))['features'] if f['properties']['ADM0_A3']=='PHL'][0]
near=ph.buffer(.08);shapely.prepare(near);wide=ph.buffer(.6);shapely.prepare(wide)
R=lambda v:round(float(v),4)
clean=lambda s:re.sub(r'\s+',' ',s).strip()
# ---- peaks
P=[]
for f in json.load(open(S+'/phl/repo/data/geojson/_index.geojson'))['features']:
    lo,la=f['geometry']['coordinates'][:2];p=f['properties'];P.append([clean(p['name']),R(la),R(lo),round(p['elev']),1 if p.get('is_volc') else 0,0])
norm=lambda s:re.sub(r'\b(mount|mt|peak|peaks|mountain|volcano|bundok|hill|ng)\b|[^a-z0-9]','',s.lower())
def km(a,b,c,d):return 111.2*math.hypot(a-c,(b-d)*math.cos(math.radians(a)))
n0=len(P);bad=0
for r in pq.read_table(S+'/land.parquet').to_pylist():
    if r['class'] not in('peak','volcano','hill'):continue
    g=shapely.from_wkb(r['geometry']).centroid
    if not near.contains(g):continue
    la,lo=g.y,g.x;nm=clean(r['name'])
    if any((d:=km(la,lo,q[1],q[2]))<.4 or (d<5 and norm(q[0])==norm(nm)) for q in P):continue
    e=r['elev']
    if e is None:
        m=re.match(r'\s*([\d.]+)',dict(r['tags'] or []).get('ele') or '');e=float(m[1]) if m else None
    h=dem(la,lo,2);est=0
    if e is None or abs(e-h)>max(150,.25*h):bad+=e is not None;e,est=h,1
    if e<15:continue
    P.append([nm,R(la),R(lo),round(e),1 if r['class']=='volcano' else 0,est])
print('peaks',len(P),'from phl',n0,'bad ele replaced',bad)
# ---- water
wt=pq.read_table(S+'/water.parquet').to_pylist();lakes=[];bays=[];riv=collections.defaultdict(list)
for r in wt:
    c=r['class'];g=shapely.from_wkb(r['geometry']);nm=clean(r['name']);en=dict(r['common'] or []).get('en')
    if en and en!=nm:nm=en
    if c=='river' and 'Line' in g.geom_type and near.intersects(g):riv[nm].append(g)
    elif c in('lake','water','reservoir','lagoon','oxbow') and 'Polygon' in g.geom_type and near.intersects(g):
        g=max(g.geoms,key=lambda q:q.area) if g.geom_type=='MultiPolygon' else g
        a=g.area*111.2**2*math.cos(math.radians(g.centroid.y))
        if a<.03:continue
        s=g.simplify(.0004 if a>1 else .0002);q=g.representative_point()
        lakes.append([nm,round(a,2),round(dem(q.y,q.x,1,np.median)),[v for x,y in s.exterior.coords for v in(R(y),R(x))]])
    elif c in('bay','strait') and wide.intersects(g):
        a=0;pts=[]
        if 'Polygon' in g.geom_type:
            a=g.area*12000;b=g.bounds;n=7
            pts=[(y,x) for x in np.linspace(b[0],b[2],n) for y in np.linspace(b[1],b[3],n) if g.contains(Point(x,y))]
        elif 'Line' in g.geom_type:pts=[(q.y,q.x) for q in(g.interpolate(t,normalized=True) for t in np.linspace(.1,.9,7))]
        if not pts:q=g.representative_point();pts=[(q.y,q.x)]
        bays.append([nm,c,round(a,1),[v for y,x in pts for v in(R(y),R(x))]])
rivers=[]
for nm,gs in riv.items():
    u=unary_union(gs)
    m=linemerge(u) if u.geom_type=='MultiLineString' else u
    for g in(m.geoms if hasattr(m,'geoms') else [m]):
        L=g.length*110
        if L<2:continue
        rivers.append([nm,round(L,1),[v for x,y in g.simplify(.0005).coords for v in(R(y),R(x))]])
# ---- sea names: coarse index grid; nearest named sea fills gaps
al={'South China Sea':['West Philippine Sea','South China Sea'],'Philippine Sea':['Philippine Sea','Pacific Ocean']}
seas=[];geo=[]
for f in json.load(open(S+'/ne/ne_10m_geography_marine_polys.json'))['features']:
    n=f['properties']['name'];g=shape(f['geometry']).buffer(0)
    if n and g.intersects(box(W,SO,E,NO)):geo.append((n,g.intersection(box(W-1,SO-1,E+1,NO+1))))
geo.append(('Manila Bay',Polygon([(120.52,14.80),(121.0,14.80),(121.0,14.47),(120.90,14.44),(120.62,14.31),(120.57,14.42)])))
geo.append(('Camotes Sea',Polygon([(124.03,10.35),(124.05,11.0),(124.4,11.0),(124.75,10.7),(124.75,10.2),(124.1,10.2)])))
geo+=[('Lingayen Gulf',Polygon([(119.88,16.42),(120.32,16.62),(120.45,16.3),(120.42,15.98),(120.0,15.95),(119.88,16.05)])),
('Albay Gulf',Polygon([(123.72,13.2),(123.72,13.05),(124.0,12.98),(124.17,13.08),(124.1,13.2),(123.85,13.25)])),
('Lagonoy Gulf',Polygon([(123.45,13.75),(123.55,13.4),(123.85,13.32),(124.1,13.45),(124.1,13.6),(123.95,13.85),(123.6,13.9)])),
('Moro Gulf',Polygon([(122.1,6.9),(122.3,7.9),(123.4,7.9),(124.3,7.3),(124.05,6.2),(122.1,6.5)]))] # hand-drawn, approximate
geo.sort(key=lambda t:t[1].area);seas=[al.get(n,[n,'']) for n,_ in geo];st=.05;nx=round((E-W)/st);ny=round((NO-SO)/st);grid=[]
[shapely.prepare(g) for _,g in geo]
for j in range(ny):
    for i in range(nx):
        p=Point(W+(i+.5)*st,SO+(j+.5)*st);k=next((k for k,(_,g) in enumerate(geo) if g.contains(p)),None)
        if k is None:k=min(range(len(geo)),key=lambda k:geo[k][1].distance(p))
        grid.append(k)
rle=[]
for v in grid:
    if rle and rle[-2]==v:rle[-1]+=1
    else:rle+=[v,1]
def dump(n,o):
    json.dump(o,open(f'{OUT}/data/{n}.json','w'),separators=(',',':'),ensure_ascii=False);print(n,os.path.getsize(f'{OUT}/data/{n}.json')//1024,'KB')
dump('peaks',P);dump('water',{'lakes':lakes,'bays':bays,'rivers':rivers});dump('seas',{'w':W,'s':SO,'st':st,'nx':nx,'names':seas,'rle':rle})
print('lakes',len(lakes),'bays',len(bays),'rivers',len(rivers),'named',len({r[0] for r in rivers}),[s[0] for s in seas])
print('tiles',{k:len(v) for k,v in man.items()})
