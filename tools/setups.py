# Research (2 Jan): what came after each known set-up in the two years of his school, for stocks of any cost and for the cheap ones; bought at that moment, sold at the close; against the other stocks of the same moment; once per stock per day
import numpy as np,os,sys,json,collections
C=sys.argv[1];BOOK=sys.argv[2];E=np.load(C+'/eyes.npz');SN=list(E['SN']);NS=len(SN);ds=sorted(x[:-4] for x in os.listdir(BOOK) if x.endswith('.npz') and x<'2025');R=collections.defaultdict(list)
for d in ds:
    z=np.load(f'{BOOK}/{d}.npz');S=np.unpackbits(z['S'],2)[:,:,:NS].astype(bool);M=S.shape[1];c=2+1000*z['sp'][:,:M];o=z['o'].astype('f8');f=1000*(o[:,-1:]/o[:,:-1]-1);e=f-f.mean(0)
    for k in range(NS):
        i=np.flatnonzero(S[:,:,k].any(1));m=S[i,:,k].argmax(1)
        for a,b in zip(i,m): R[k].append((d,f[a,b],e[a,b],c[a,b]))
    r=np.random.default_rng(0);R[NS]+= [(d,f[a,b],e[a,b],c[a,b]) for a,b in zip(range(len(f)),r.integers(0,M,len(f)))]
T=[]
for k in range(NS+1):
    q=R[k]
    if len(q)<30: continue
    D=np.array([x[0] for x in q]);V=np.array([x[1:] for x in q]);V[:,:2]=V[:,:2].clip(-200,200)
    for nm,g in(('any',V[:,2]>0),('cost up to 6',V[:,2]<=6)):
        if g.sum()<30: continue
        x=V[g];dd=D[g];u=np.unique(dd);by=np.array([x[dd==a,1].mean() for a in u]);raw=np.array([x[dd==a,0].mean() for a in u]);T.append(dict(s=(SN+['ANY MOMENT'])[k],cost=nm,n=int(g.sum()),days=len(u),raw=round(float(x[:,0].mean()),2),rest=round(float(x[:,1].mean()),2),t=round(float(by.mean()/(by.std()/len(by)**.5+1e-9)),1),net=round(float((x[:,0]-x[:,2]).mean()),2),win=round(float(((x[:,0]-x[:,2])>0).mean()),3),half=[[h,int(((dd>=a)&(dd<b)).sum()),round(float((x[:,0]-x[:,2])[(dd>=a)&(dd<b)].mean()),1) if ((dd>=a)&(dd<b)).any() else None] for h,a,b in(('23a','2023-01','2023-07'),('23b','2023-07','2024-01'),('24a','2024-01','2024-07'),('24b','2024-07','2025-01'))]))
json.dump(T,open('look.json','w'))
