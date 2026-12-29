"""Extracts Philippine water, land features and ocean outlines from Overture Maps (base theme) into the current folder.
Usage: fetch_overture.py [release]"""
import sys,os,pyarrow.dataset as ds,pyarrow.compute as pc,pyarrow.fs as fs,pyarrow.parquet as pq
from concurrent.futures import ThreadPoolExecutor
REL=sys.argv[1] if len(sys.argv)>1 else '2026-12-16.0'
opt={}
if os.environ.get('HTTPS_PROXY'):opt['proxy_options']=os.environ['HTTPS_PROXY']
if os.environ.get('SSL_CERT_FILE'):opt['tls_ca_file_path']=os.environ['SSL_CERT_FILE']
s=fs.S3FileSystem(anonymous=True,region='us-west-2',**opt);f=pc.field
box=(f('bbox','xmin')<127.5)&(f('bbox','xmax')>116)&(f('bbox','ymin')<21.5)&(f('bbox','ymax')>4)
def get(out,t,flt,theme='base'):
    d=ds.dataset(f'overturemaps-us-west-2/release/{REL}/theme={theme}/type={t}/',filesystem=s,format='parquet')
    c={k:f(k) for k in('subtype','class','region','population','confidence','basic_category','hierarchies') if k in d.schema.names}
    c.update(name=f('names','primary'),common=f('names','common'),geometry=f('geometry'))
    if 'source_tags' in d.schema.names:c['tags']=f('source_tags')
    if t=='land':c['elev']=f('elevation')
    tb=d.to_table(columns=c,filter=box&flt);pq.write_table(tb,out+'.parquet');print(out,tb.num_rows)
named=f('names','primary').is_valid()
with ThreadPoolExecutor(3) as ex:
    list(ex.map(lambda a:get(*a),[('water','water',named),('land','land',named&f('class').isin(['peak','volcano','hill'])),('ocean','water',f('subtype')=='ocean'),
        ('infrastructure','infrastructure',named),('division','division',named&(f('country')=='PH'),'divisions'),('place','place',named,'places')]))
