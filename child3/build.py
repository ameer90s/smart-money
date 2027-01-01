# all candles -> everything the child can see, in 32 levels learned from 2018 only
import sys,os,json,glob,time,pickle,numpy as np,pandas as pd
from joblib import Parallel,delayed
import feat
D=feat.DATA;OUT=os.environ.get('OUT','q');os.makedirs(OUT,exist_ok=True)
def lev(X,E):
    Q=np.empty(X.shape,'u1')
    for c in range(X.shape[1]): x=X[:,c];q=np.searchsorted(E[c],x,'right').astype('u1');q[~np.isfinite(x)]=255;Q[:,c]=q
    return Q
def edges(X): return np.stack([np.nanquantile(np.where(np.isfinite(x),x,np.nan),np.linspace(0,1,33)[1:-1]) if np.isfinite(x).any() else np.zeros(31) for x in X.T])
def one(tag,E=None,cap=10**9):
    J=json.load(open(f'{D}/days.json'));DF,DD,MK=pickle.load(open(f'{D}/dl.pkl','rb'));o,M,NM,SN=feat.part(tag,np.array(J['d']),np.array(J['s']),DF,DD,MK,cap=cap)
    if E is None: return o,M,NM,SN
    np.savez(f'{OUT}/{tag}.npz',Q=lev(o[0],E[0]),Q2=lev(o[1],E[1]),Y=o[2],Y2=o[3],S=o[4]);M.to_pickle(f'{OUT}/{tag}.pkl')
if __name__=='__main__':
    t=time.time();cap=int(os.environ.get('CAP',10**9));DF,DD=feat.daily();pickle.dump((DF,DD,feat.market()),open(f'{D}/dl.pkl','wb'));print('daily',round(time.time()-t),flush=True);T=sorted(os.path.basename(f)[3:-3] for f in glob.glob(f'{D}/vw-*.gz'));T=[x for x in T if x<'2026']
    a,_,NM,SN=one(T[0],cap=cap);r=np.random.default_rng(0);i=r.permutation(len(a[0]))[:150000];E=(edges(a[0][i]),edges(a[1][i]));pickle.dump((E,NM,SN),open(f'{OUT}/names.pkl','wb'));del a
    Parallel(int(os.environ.get('J','3')))(delayed(one)(x,E,cap) for x in T);print('all',round(time.time()-t),'s')
