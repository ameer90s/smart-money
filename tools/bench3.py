# Research (2 Jan): his sorting turns over with the market (good on rising days, upside down on falling ones). Does he sort better when the part of each move that only followed the market is taken out of the lesson? 2023-2024, each day unseen when judged
import numpy as np,os,sys,json,time,collections
C=sys.argv[1];BOOK=sys.argv[2];from scipy.stats import norm
LZ=np.r_[norm.ppf((np.arange(32)+.5)/32),np.zeros(224)].astype('f4');DT=(np.arange(256)/254*5-2.5).astype('f4');DT[255]=0;E=np.load(C+'/eyes.npz');NM=list(E['NM']);F=len(NM);NS=len(E['SN']);ds=sorted(x[:-4] for x in os.listdir(BOOK) if x.endswith('.npz') and x<'2025');t0=time.time();first=60;CAP=6
B=np.load(os.path.dirname(os.path.abspath(__file__))+'/beta.npz');BS={x:k for k,x in enumerate(B['s'])};BD={x:k for k,x in enumerate(B['d'])};BB=B['b'].astype('f4')
nz=lambda y:(y-y.mean(0))/((y-y.mean(0)).std(0)+1e-9)
def load(d):
    z=np.load(f'{BOOK}/{d}.npz');c=2+1000*z['sp'][:,:z['Q'].shape[1]];b=np.array([BB[BD[d],BS[x]] if x in BS else np.nan for x in z['sy']]);i=np.flatnonzero((c[:,min(1,c.shape[1]-1)]<=CAP)&np.isfinite(b));b=b[i][:,None];X=np.concatenate([LZ[z['Q'][i]],np.unpackbits(z['S'][i],2)[:,:,:NS].astype('f4'),DT[z['N'][i]],np.repeat(nz(b)[:,None],z['Q'].shape[1],1)],2);o=z['o'][i].astype('f8');f=o[:,-1:]/o[:,:-1]-1;X-=X.mean(0);mk=f.mean(0)/b.mean();g=f-b*mk;adr=z['adr'][i][:,None];return X,f,g,adr,c[i],f.mean(0),b
G=[];H={'as it happened':[],'market taken out':[]};n=len(ds)
for d in ds:
    X,f,g,adr,c,mm,b=load(d);P=X.shape[2];A=X.reshape(-1,P);G.append((A.T@A/len(A)).astype('f4'))
    for k,y in zip(H,(f,g)): H[k].append((A.T@nz((y/adr).clip(-3,3)).astype('f4').ravel()/len(A)).astype('f4'))
print('days',n,round(time.time()-t0),'s',flush=True);LAM=(1.,3.,10.,30.,100.);res=collections.defaultdict(list)
for a in range(first,n,10):
    WT={}
    for W in(60,250,10**6):
        lo=max(0,a-W);gg=sum(G[i].astype('f8') for i in range(lo,a))/(a-lo)
        for k in H:
            h=sum(H[k][i].astype('f8') for i in range(lo,a))/(a-lo)
            for l in LAM: WT[(W,k,l)]=np.linalg.solve(gg+l*np.eye(P),h).astype('f4')
    ks=list(WT);S=np.stack([WT[k] for k in ks],1)
    for i in range(a,min(a+10,n)):
        X,f,g,adr,c,mm,b=load(ds[i]);Y=nz((f/adr).clip(-3,3));Yg=nz((g/adr).clip(-3,3));p=X@S;r=1000*f;rg=1000*g
        for j,k in enumerate(ks):
            q=p[:,:,j];qn=nz(q);e=q*adr;t=e>=np.quantile(e,.98,axis=0);qb=nz(q)-(nz(q)*nz(np.repeat(b,q.shape[1],1))).mean(0)*nz(np.repeat(b,q.shape[1],1));res[k].append((float((qn*Y).mean()),float((qn*Yg).mean()),float((r-r.mean(0))[t].mean()),float(rg[t].mean()),float((r-c)[t].mean()),float(1000*mm.mean()),float((qn*nz(np.repeat(b,q.shape[1],1))).mean())))
T=[]
for k,v in res.items():
    v=np.array(v);se=lambda x:x.std()/len(x)**.5;h=len(v)//3;up=v[:,5]>np.quantile(v[:,5],2/3);dn=v[:,5]<np.quantile(v[:,5],1/3);T.append(dict(days='all' if k[0]>9999 else k[0],lesson=k[1],care=k[2],link=round(float(100*v[:,0].mean()),2),t=round(float(v[:,0].mean()/se(v[:,0])),1),clean=round(float(100*v[:,1].mean()),2),tc=round(float(v[:,1].mean()/se(v[:,1])),1),clean_thirds=[round(float(100*x.mean()),1) for x in(v[:h,1],v[h:2*h,1],v[2*h:,1])],wobble=round(float(100*v[:,0].std()),1),clean_wobble=round(float(100*v[:,1].std()),1),rising=round(float(100*v[up,0].mean()),1),falling=round(float(100*v[dn,0].mean()),1),clean_rising=round(float(100*v[up,1].mean()),1),clean_falling=round(float(100*v[dn,1].mean()),1),best=round(float(v[:,2].mean()),2),best_clean=round(float(v[:,3].mean()),2),tb=round(float(v[:,3].mean()/se(v[:,3])),1),net=round(float(v[:,4].mean()),2),leans_on_beta=round(float(v[:,6].mean()),2)))
T.sort(key=lambda x:(x['lesson'],str(x['days']),x['care']))
for x in T: print(x)
json.dump(T,open('look.json','w'))
