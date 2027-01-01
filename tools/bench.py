# Research (2 Jan): how well can what the child sees sort winners from losers, day after day on days not yet seen, when the signs are simply added with the weights the past gave them? 2023-2024 only; no exam day is touched.
import numpy as np,os,sys,json,time
C=sys.argv[1];BOOK=sys.argv[2];sys.path.insert(0,C);from scipy.stats import norm
LZ=np.r_[norm.ppf((np.arange(32)+.5)/32),np.zeros(224)].astype('f4');DT=(np.arange(256)/254*5-2.5).astype('f4');DT[255]=0;E=np.load(C+'/eyes.npz');NM=list(E['NM']);F=len(NM);ds=sorted(x[:-4] for x in os.listdir(BOOK) if x.endswith('.npz') and x<os.environ.get('END','2025'));t0=time.time();out={};NS=len(E['SN'])
def load(d):
    z=np.load(f'{BOOK}/{d}.npz');X=np.concatenate([LZ[z['Q']],np.unpackbits(z['S'],2)[:,:,:NS].astype('f4'),DT[z['N']]],2);o=z['o'].astype('f8');adr=z['adr'][:,None];M=X.shape[1];c=2+1000*z['sp'][:,:M];f=o[:,-1:]/o[:,:-1]-1;k=np.minimum(np.arange(M)+4,M);f1=o[:,k]/o[:,:-1]-1;X-=X.mean(0);return X,f,f1,adr,c
def norm_(y): y=y-y.mean(0);return y/(y.std(0)+1e-9)
P=None;G=[];H={'close':[],'hour':[]};n=len(ds);keep=[]
for d in ds:
    X,f,f1,adr,c=load(d);P=X.shape[2];A=X.reshape(-1,P);G.append((A.T@A/len(A)).astype('f4'))
    for k,y in(('close',f),('hour',f1)): H[k].append((A.T@norm_((y/adr).clip(-3,3)).astype('f4').ravel()/len(A)).astype('f4'))
print('days',n,'signs',P,round(time.time()-t0),'s',flush=True);own=np.arange(P)<F+NS;res=[]
sets={'own signs':own,'own + alike':np.ones(P,bool)};LAM=(.3,1.,3.,10.,30.);first=max(20,int(os.environ.get('FIRST','60')));pr={}
CG={}
def solve(W,a,tg):
    lo=max(0,a-W);k=a-lo
    if (a,lo) not in CG:
        CG.clear() if len(CG)>3 else None;g=np.zeros((P,P),'f8')
        for i in range(lo,a): g+=G[i]
        CG[(a,lo)]=g/k
    return CG[(a,lo)],sum(H[tg][i].astype('f8') for i in range(lo,a))/k
B=list(range(first,n,10));WT={}
for a in B:
    for W in(10,60,250,10**6):
        for tg in H:
            g,h=solve(W,a,tg)
            for sn,ix in sets.items():
                gg=g[np.ix_(ix,ix)];hh=h[ix]
                for l in LAM: w=np.zeros(P);w[ix]=np.linalg.solve(gg+l*np.eye(ix.sum()),hh);WT[(a,W,tg,sn,l)]=w.astype('f4')
    for i in range(a,min(a+10,n)):
        X,f,f1,adr,c=load(ds[i]);Y={'close':norm_((f/adr).clip(-3,3)),'hour':norm_((f1/adr).clip(-3,3))};net=1000*f-c;ks=[k for k in WT if k[0]==a];S=np.stack([WT[k] for k in ks],1);p=(X@S)
        for j,k in enumerate(ks): q=p[:,:,j];qn=norm_(q);L=float((qn*Y[k[2]]).mean());Lc=float((qn*Y['close']).mean());e=(q*adr);t=e>=np.quantile(e,.99);res.append((i,)+k[1:]+(L,Lc,float(net[t].mean()),float((1000*f)[t].mean()),float(net.mean())))
    WT={};print(ds[a],round(time.time()-t0),'s',flush=True)
import collections;D=collections.defaultdict(list)
for r in res: D[r[1:5]].append((r[0],)+r[5:])
T=[]
for k,v in D.items():
    v=np.array(v);h=len(v)//3;T.append(dict(days='all' if k[0]>9999 else k[0],aim=k[1],signs=k[2],care=k[3],link=round(100*v[:,1].mean(),2),t=round(v[:,1].mean()/(v[:,1].std()/len(v)**.5),1),to_close=round(100*v[:,2].mean(),2),thirds=[round(100*x.mean(),2) for x in(v[:h,1],v[h:2*h,1],v[2*h:,1])],top_net=round(v[:,3].mean(),2),top_raw=round(v[:,4].mean(),2),all_net=round(v[:,5].mean(),2)))
for x in T:
    for k in x:
        if isinstance(x[k],np.floating): x[k]=float(x[k])
    x['thirds']=[float(v) for v in x['thirds']]
for x in sorted(T,key=lambda x:(str(x['days']),x['aim'],x['signs'],x['care'])): print(x)
json.dump(T,open('look.json','w'))
