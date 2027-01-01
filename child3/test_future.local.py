import sys;sys.path.insert(0,'.');import feat,numpy as np,pandas as pd,json,gzip
Rq=json.load(open('/home/claude/chk/vwx/vreq.json'));DAY=np.array([r[0] for r in Rq['r']]);SY=np.array(Rq['s']);import os,pickle
if os.path.exists('/tmp/dl.pkl'): DF,DD=pickle.load(open('/tmp/dl.pkl','rb'))
else: DF,DD=feat.daily();pickle.dump((DF,DD),open('/tmp/dl.pkl','wb'))
MK=feat.market();o,M,NM,SN=feat.part('2024a',DAY,SY,DF,DD,MK,cap=800);L=feat.load
CUT=90   # blank every candle after the moment: nothing seen before may change
def l2(f): d,j,r,p,v=L(f);p=p.copy();v=v.copy();p[:,CUT+2:]=np.nan;v[:,CUT+2:]=0;return d,j,r,p,v
mk2={k:x.copy() for k,x in MK[1].items()}
feat.load=l2;src=open('feat.py').read();ok_=[]
import types;m=types.ModuleType('f2');exec(compile(src.replace('(np.isfinite(p[:,:,3]).sum(1)>90)','True'),'f2','exec'),m.__dict__);full=types.ModuleType('f3');exec(compile(src.replace('(np.isfinite(p[:,:,3]).sum(1)>90)','True'),'f3','exec'),full.__dict__);a=full.part('2024a',DAY,SY,DF,DD,MK,cap=800);m.load=l2;b=m.part('2024a',DAY,SY,DF,DD,MK,cap=800)
ka=a[1][a[1].t<=CUT];kb=b[1][b[1].t<=CUT];z=ka.reset_index().merge(kb.reset_index(),on=['d','s','t']);print(len(ka),len(kb),len(z));A=a[0][0][z.index_x];B=b[0][0][z.index_y];df=np.nanmax(abs(A-B),0);print('features that change when the future is hidden:',[(NM[i],float(df[i])) for i in np.flatnonzero(df>1e-3)],(np.isnan(A)!=np.isnan(B)).sum());k=(z.t+6<=CUT).values;A=a[0][1][z.index_x][k];B=b[0][1][z.index_y][k];print('after 30m',np.flatnonzero(np.nanmax(abs(A-B),0)>1e-3),'setups same',(a[0][4][z.index_x]==b[0][4][z.index_y]).all())
# how many stock-days
tot=0
for t in('2022a','2023b','2024a','2025a','2025b'):
    o,M,NM,SN=feat.part(t,DAY,SY,DF,DD,MK,cap=10) if 0 else (0,0,0,0)
    d,j,ref,p,v=L(f'/tmp/cd/vw-{t}.gz');J=DF.reindex(pd.MultiIndex.from_arrays([SY[j],DAY[d]]));raw=p[:,66,0]*ref;s=np.exp(np.c_[np.ones(len(d)),np.log(raw),J.ladv.values,np.log(J.adr.values),np.full(len(d),np.log(60)),np.log(raw)**2]@feat.B[:-1])*feat.B[-1]/100
    for lim in(.001,.0015,.003): print(t,lim,(np.isfinite(raw)&(J.adr.values>=.025)&(raw>5)&(J.ladv.values>np.log(15e6))&(s<=lim)).sum(),end=' ')
    print(len(set(d)))
