# The school's book (user, 2 Jan): the child studies from 2023 and 2024, and is examined on days he never saw. Claude's part is only the data: what was visible at each moment, what came after, and what the stocks that move like this one were doing.
# python books.py <part> <parts>   writes one small file for every session: about 150 stocks at a moment every 15 minutes, with the bare candles.
import numpy as np,pandas as pd,os,sys,time
from multiprocessing import Pool
import own,featm
from own import LZ,M0,series
BOOK=os.environ.get('BOOK','book');EYES=np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)),os.environ.get('EYES','eyes.npz')));E=EYES['E'];NM=list(EYES['NM']);SN=list(EYES['SN']);KX=np.array([k for k,x in enumerate(NM) if x.startswith(('5m: ','1m: ')) or (x.startswith('story: ') and not x.startswith('story: all stocks'))]);DT=(np.arange(256)/254*5-2.5).astype('f4');DT[255]=0;LRT=None
def returns():
    D=pd.read_csv(f'{featm.DATA}/daily.csv.gz',header=None,names=['s','d','o','h','l','c','v'],keep_default_na=False).drop_duplicates(['s','d']);C=D.pivot(index='d',columns='s',values='c').sort_index();return np.log(C/C.shift()).clip(-.3,.3)
def kin(L,d,sy,k=8):   # the stocks that moved most like each one in the 120 sessions BEFORE this day, the market taken out
    q=L.index.searchsorted(d);W=L.iloc[max(0,q-120):q].reindex(columns=sy).values;ok=np.isfinite(W).mean(0)>.7;W=W-np.nanmean(W,1,keepdims=True);W=np.nan_to_num(W);W-=W.mean(0);W/=W.std(0)+1e-9;W[:,~ok]=0;R=W.T@W/max(len(W),1);np.fill_diagonal(R,-9);R[:,~ok]=-9;k=min(k,len(sy)-1);N=np.argpartition(-R,k-1,1)[:,:k];t=np.take_along_axis(R,N,1).mean(1);t[~ok]=0;return N,np.clip(t,0,1).astype('f4'),ok
def see(a,T=None):   # everything visible at the five-minute candles T of one day, as levels between the edges he already knows
    d,prev,ctx=a;z=featm.day(d,prev,*ctx,grid=True);assert list(z['NM'])==NM and list(z['SN'])==SN;n=len(z['sy'])-2;T=np.arange(66,z['END']//5) if T is None else T;cols=list(z['G'].values());nd=z['dj'].shape[1];Q=np.full((n,len(T),len(NM)),255,'u1')
    def lv(x,e): q=np.searchsorted(e,x,'right').astype('u1');return np.where(np.isfinite(x),q,255).astype('u1')
    for k,x in enumerate(cols): Q[:,:,k]=lv(x[:n,T],E[k])
    for k in range(nd): Q[:,:,len(cols)+k]=lv(z['dj'][:n,k],E[len(cols)+k])[:,None]
    for k,x in enumerate(z['mk'].values()): Q[:,:,len(cols)+nd+k]=lv(x[T],E[len(cols)+nd+k])[None]
    S=np.packbits(np.stack([z['S'][k][:n,T] for k in z['SN']],2).astype('u1'),2);Nb,tight,ok=kin(LRT,d,z['sy'][:n]);A=np.zeros((n,len(T),len(KX)),'f4');q=Q[:,:,KX]
    for j in range(Nb.shape[1]): A+=LZ[q[Nb[:,j]]]
    A/=Nb.shape[1];N=np.round((A+2.5)/5*254).clip(0,254).astype('u1');N[~ok]=255;f=lambda k:z[k][:,:720];r5=lambda x,g:g(x.reshape(len(x),144,5));o,h,l,c,v=[f(k) for k in 'ohlcv'];R1=series(o,h,l,c,v,z['adr']);R5=series(o[:,::5],r5(h,lambda y:y.max(2)),r5(l,lambda y:y.min(2)),c[:,4::5],r5(v,lambda y:y.sum(2)),z['adr']);M=int(z['END'])-5-M0;sp=np.repeat(z['spr'][:n],5,1)[:,4:][:,:716];sp=np.c_[sp[:,:1].repeat(4,1),sp][:,M0-1:M0-1+M+1]
    return dict(n=n,T=T,Q=Q,S=S,N=N,tight=tight,R1=R1[:n].astype('f2'),R5=R5[:n].astype('f2'),RS=R1[n].astype('f2'),o=z['q'][:n][:,M0:M0+M+1].astype('f8'),sp=sp.astype('f4'),sy=z['sy'][:n],adr=z['adr'][:n].astype('f4'),M=M)
def page(a):   # one session for the school
    d=a[0];half=None;t0=time.time();z=None
    for M in(375,195):   # a short session ends at 13:00
        mm=np.arange(0,M,15);T=(mm+M0)//5-1
        z=see(a,T)
        if z['M']==M: break
    n=z['n'];r=np.random.default_rng(int(d.replace('-','')));c=2+1000*z['sp'][:,min(25,z['M'])];ch=np.flatnonzero(c<=6);ch=r.permutation(ch)[:100];re=np.setdiff1d(np.arange(n),ch);i=np.sort(np.r_[ch,r.permutation(re)[:150-len(ch)]]);at=np.r_[mm,z['M']]
    np.savez(f'{BOOK}/{d}.npz',Q=z['Q'][i],S=z['S'][i],N=z['N'][i],tight=z['tight'][i],R1=z['R1'][i],R5=z['R5'][i],RS=z['RS'],o=z['o'][i][:,at],sp=z['sp'][i][:,at],sy=z['sy'][i],adr=z['adr'][i],mm=mm,M=z['M']);return d,len(i),round(time.time()-t0)
def whole(a):   # a full day, every stock and every minute (the exam, and the days he lived before the school)
    d=a[0];z=see(a);b=f'{own.ST}/{d}';np.save(b+'-Q.npy',z['Q']);np.save(b+'-N.npy',z['N']);np.savez(b+'.npz',**{k:z[k] for k in('S','tight','R1','R5','RS','o','sp','sy','adr','M')});return d
class Seen:
    def finish(s,o,sp,adr,mix):
        if mix is not None: j=np.random.default_rng(mix*1000+int(s.d.replace('-',''))%9973).permutation(s.n);o,sp,adr=o[j],sp[j],adr[j]   # the control family: what it sees belongs to one stock, what happens to another
        s.o=o.astype('f8');s.sp=sp;s.adr=adr;s.D=(1000*(s.o[:,1:]/s.o[:,:-1]-1)).clip(-150,150).astype('f4');s.cost=(2+1000*sp).astype('f4')[:,:s.M]
class Book(Seen):
    def __init__(s,d,mix=None):
        z=np.load(f'{BOOK}/{d}.npz');s.d=d;s.Q,s.S,s.N,s.tight,s.sy,s.mm=[z[k] for k in('Q','S','N','tight','sy','mm')];s.R1,s.R5,s.RS=[z[k].astype('f4') for k in('R1','R5','RS')];s.n=len(s.Q);s.M=len(s.mm);s.dt=15;s.qi=np.arange(s.M);s.ti=(s.mm+M0)//5-1-66;s.last=s.mm+M0-1;s.full=False;s.finish(z['o'],z['sp'],z['adr'],mix)
class Full(Seen):
    def __init__(s,d,mix=None):
        b=f'{own.ST}/{d}';z=np.load(b+'.npz');s.d=d;s.Q=np.load(b+'-Q.npy',mmap_mode='r');s.N=np.load(b+'-N.npy',mmap_mode='r');s.S,s.tight,s.sy=[z[k] for k in('S','tight','sy')];s.R1,s.R5,s.RS=[z[k].astype('f4') for k in('R1','R5','RS')];s.n=len(s.Q);s.M=int(z['M']);s.mm=np.arange(s.M);s.dt=1;s.ti=(s.mm+M0)//5-1-66;s.qi=s.ti;s.last=s.mm+M0-1;s.full=True;s.finish(z['o'],z['sp'],z['adr'],mix)
def main(k,K):
    global LRT
    os.makedirs(BOOK,exist_ok=True);t0=time.time();SY,DS,DF,DD=featm.ready();LRT=returns();prev=dict(zip(DS[1:],DS[:-1]));a,b=os.environ.get('SCHOOL','2023-01-03:2024-12-31').split(':');ds=[x for x in DS[1:] if a<=x<=b];ds=ds[k*len(ds)//K:(k+1)*len(ds)//K];print('part',k,len(ds),ds[0],ds[-1],round(time.time()-t0),'s',flush=True)
    with Pool(int(os.environ.get('W','3'))) as p:
        for q,x in enumerate(p.imap(page,[(d,prev[d],(SY,DF,DD)) for d in ds],chunksize=1)):
            if q%10==0: print(*x,round(time.time()-t0),'s',flush=True)
if __name__=='__main__': main(int(sys.argv[1]),int(sys.argv[2]))
