# One lesson on one month, step by step: he studies three weeks and is asked about the fourth, for each of the four weeks; then he studies again with his own mistakes repeated, and is asked again. Nothing moves to the next month.
import numpy as np,pandas as pd,sys,os,json,time
import brainm,featm
from brainm import *
W=[4,6,16,17,18]
def within(p,y,g):   # inside the same minute: does a random winner stand above a random loser?
    o=np.lexsort((p,g));g,y=g[o],y[o];r=pd.Series(np.arange(len(g))).groupby(g).rank().values;q=pd.DataFrame(dict(g=g,r=r,w=y)).groupby('g').apply(lambda z:pd.Series(dict(u=z.r[z.w].sum()-z.w.sum()*(z.w.sum()+1)/2,n=z.w.sum()*(~z.w).sum())));return float(q.u.sum()/q.n.sum())
def main(mo,arm,seed,rounds=3):
    t0=time.time();SY,DS,DF,DD=featm.ready();ctx=(SY,DF,DD);prev=dict(zip(DS[1:],DS[:-1]));ds=[d for d in DS[1:] if d[:7]==mo];E,(Q,Y,_,S,M)=month(ds,prev,ctx,None,False,3);d=pd.factorize(M.d)[0];tt=M.t.values;g=d*1000+tt;n=len(Q);NM,SN=brainm.NMS;r=np.random.default_rng(seed);print(mo,arm,seed,n,'moments',round(time.time()-t0),'s',flush=True)
    if 'mixed' in arm: o=np.lexsort((r.random(n),g));b=np.argsort(g,kind='stable');Y=Y.copy();Y[b]=Y[o]
    yc=np.clip(Y,-60,80);T=yc/25
    if 'rel' in arm: T=((yc-pd.DataFrame(yc).groupby(g).transform('mean').values)/25).astype('f4')
    B=(Y>0).astype('f4');wk=np.minimum(d*4//len(ds),3);sur=np.zeros(n);sp=M.sp.values;ok=sp<=.3;day=NM.index('story: time of day');out=[]
    mk=np.array([k.startswith(('SPY','QQQ','story: all stocks')) or k in('story: weekday',) for k in NM])
    for rd in range(rounds):
        P=np.zeros(Y.shape,'f4');PB=P.copy();share=[]
        for f in range(4):
            tr=np.flatnonzero(wk!=f);te=np.flatnonzero(wk==f);c=Child(Q.shape[1],S.shape[1],NM,SN,seed,memory=False);mem=np.zeros((1,3),'f4')
            for ep in range(2+rd):
                j=r.permutation(tr)
                if rd: p=sur[tr]**2+1e-3;j=np.r_[j,r.choice(tr,len(tr)//2,p=p/p.sum())];j=r.permutation(j)   # his own mistakes, again
                for a in range(0,len(j),1024): k=j[a:a+1024];X=c.inp(Q[k],S[k],mem);[N.step(X,T[k],B[k],6e-4/(1+rd)) for N in c.nets]
            for a in range(0,len(te),20000): k=te[a:a+20000];X=c.inp(Q[k],S[k],mem);P[k],PB[k]=c.think(X)
            top=te[np.argsort(-P[te,16])[:40]];G=np.array([c.why(c.inp(Q[[z]],S[[z]],mem)[0],16)[:c.F] for z in top]);share.append((np.abs(G[:,mk]).sum()/np.abs(G).sum(),[NM[z] for z in np.argsort(-G.mean(0))[:6]]))
        sur=np.abs(P/25-T).mean(1);z=dict(month=mo,arm=arm,seed=seed,round=rd+1,market_share=round(float(np.mean([s[0] for s in share])),3),why=[s[1] for s in share])
        for nm,k in(('all',np.ones(n,bool)),('spread<=0.3%',ok)):
            k=np.flatnonzero(k);q={}
            for w in W:
                p=P[k,w];y=Y[k,w];m=p>=np.quantile(p,.99);gm=pd.Series(y).groupby(g[k]).transform('mean').values;by=pd.Series(y[m]).groupby(d[k][m]).agg(['sum','size']);best=by['sum'].nlargest(2).index;q[EXN[w]]=dict(auc=round(auc(p,y>0),4),same_minute=round(within(p,y>0,g[k]),4),avg=round(float(y.mean()),2),top1=round(float(y[m].mean()),2),top1_vs_same_minute=round(float((y-gm)[m].mean()),2),days=int(len(by)),without_2_best_days=round(float(by.drop(best)['sum'].sum()/max(by.drop(best)['size'].sum(),1)),2),losers_refused=round(float((y[~m]<=0).sum()/(y<=0).sum()),4),win_avg=round(float((y>0).mean()),3),win_top1=round(float((y[m]>0).mean()),3),said_top1=round(float(PB[k,w][m].mean()),3))
            z[nm]=q
        z['weeks']=[round(within(P[wk==f][:,16],Y[wk==f][:,16]>0,g[wk==f]),4) for f in range(4)];z['secs']=round(time.time()-t0);print(json.dumps(z),flush=True);out.append(z)
    json.dump(out,open(f"{os.environ.get('RES','resm')}/lesson-{mo}-{arm}{seed}.json",'w'))
if __name__=='__main__': os.makedirs(os.environ.get('RES','resm'),exist_ok=True);main(sys.argv[1],sys.argv[2],int(sys.argv[3]))
