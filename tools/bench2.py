# Research (2 Jan): the same question among the cheap stocks only (cost up to $6 per $1000), early in the day against the rest of it; 2023-2024, each day unseen when judged
import numpy as np,os,sys,json,time,collections
C=sys.argv[1];BOOK=sys.argv[2];from scipy.stats import norm
LZ=np.r_[norm.ppf((np.arange(32)+.5)/32),np.zeros(224)].astype('f4');DT=(np.arange(256)/254*5-2.5).astype('f4');DT[255]=0;E=np.load(C+'/eyes.npz');NM=list(E['NM']);F=len(NM);NS=len(E['SN']);ds=sorted(x[:-4] for x in os.listdir(BOOK) if x.endswith('.npz') and x<os.environ.get('END','2025'));t0=time.time();first=int(os.environ.get('FIRST','60'));CAP=float(os.environ.get('CAP','6'))
def load(d):
    z=np.load(f'{BOOK}/{d}.npz');c=2+1000*z['sp'][:,:z['Q'].shape[1]];i=np.flatnonzero(c[:,min(1,c.shape[1]-1)]<=CAP);X=np.concatenate([LZ[z['Q'][i]],np.unpackbits(z['S'][i],2)[:,:,:NS].astype('f4'),DT[z['N'][i]]],2);o=z['o'][i].astype('f8');f=o[:,-1:]/o[:,:-1]-1;X-=X.mean(0);return X,f,z['adr'][i][:,None],c[i]
def nz(y): y=y-y.mean(0);return y/(y.std(0)+1e-9)
parts={'9:35-10:05':slice(0,3),'10:20-12:35':slice(3,13),'after 12:50':slice(13,None),'all day':slice(0,None)};G={k:[] for k in parts};H={k:[] for k in parts};n=len(ds);cnt=[]
for d in ds:
    X,f,adr,c=load(d);P=X.shape[2];Y=nz((f/adr).clip(-3,3)).astype('f4');cnt.append(len(X))
    for k in('9:35-10:05','10:20-12:35','after 12:50'):
        A=X[:,parts[k]].reshape(-1,P)
        if not len(A): G[k].append(np.zeros((P,P),'f4'));H[k].append(np.zeros(P,'f4'));continue
        G[k].append((A.T@A/len(A)).astype('f4'));H[k].append((A.T@Y[:,parts[k]].ravel()/len(A)).astype('f4'))
w3=np.array([3,10,12])/25;print('days',n,'stocks a day',np.mean(cnt).round(),round(time.time()-t0),'s',flush=True);own=np.arange(P)<F+NS;sets={'own':own,'own+alike':np.ones(P,bool)};LAM=(1.,3.,10.,30.,100.);res=collections.defaultdict(list)
for a in range(first,n,10):
    WT={}
    for W in(10,60,250,10**6):
        lo=max(0,a-W);g3={k:sum(G[k][i].astype('f8') for i in range(lo,a))/(a-lo) for k in('9:35-10:05','10:20-12:35','after 12:50')};h3={k:sum(H[k][i].astype('f8') for i in range(lo,a))/(a-lo) for k in g3};g3['all day']=sum(w*g3[k] for w,k in zip(w3,list(g3)));h3['all day']=sum(w*h3[k] for w,k in zip(w3,list(h3)))
        for tr in('9:35-10:05','all day'):
            for sn,ix in sets.items():
                gg=g3[tr][np.ix_(ix,ix)];hh=h3[tr][ix]
                for l in LAM: w=np.zeros(P,'f4');w[ix]=np.linalg.solve(gg+l*np.eye(ix.sum()),hh);WT[(W,tr,sn,l)]=w
    ks=list(WT);S=np.stack([WT[k] for k in ks],1)
    for i in range(a,min(a+10,n)):
        X,f,adr,c=load(ds[i]);Y=nz((f/adr).clip(-3,3));p=X@S;r=1000*f;m0=r-r.mean(0)
        for j,k in enumerate(ks):
            q=p[:,:,j];qn=nz(q)
            for pt in('9:35-10:05','10:20-12:35','after 12:50'):
                s=parts[pt]
                if k[1]=='9:35-10:05' and pt!='9:35-10:05': continue
                e=q[:,s]*adr;t=e>=np.quantile(e,.98,axis=0);res[k+(pt,)].append((i,float((qn[:,s]*Y[:,s]).mean()),float(m0[:,s][t].mean()),float(r[:,s][t].mean()),float((r-c)[:,s][t].mean()),float(c[:,s][t].mean())))
    if a%50<10: print(ds[a],round(time.time()-t0),'s',flush=True)
T=[]
for k,v in res.items():
    v=np.array(v);h=len(v)//3;se=lambda x:x.std()/len(x)**.5;T.append(dict(days='all' if k[0]>9999 else k[0],learned_on=k[1],signs=k[2],care=k[3],at=k[4],link=round(float(100*v[:,1].mean()),2),t=round(float(v[:,1].mean()/se(v[:,1])),1),thirds=[round(float(100*x.mean()),1) for x in(v[:h,1],v[h:2*h,1],v[2*h:,1])],best_vs_rest=round(float(v[:,2].mean()),2),bt=round(float(v[:,2].mean()/se(v[:,2])),1),raw=round(float(v[:,3].mean()),2),net=round(float(v[:,4].mean()),2),cost=round(float(v[:,5].mean()),2)))
T.sort(key=lambda x:(x['at'],x['learned_on'],x['signs'],str(x['days']),x['care']))
for x in T: print(x)
json.dump(T,open('look.json','w'))
