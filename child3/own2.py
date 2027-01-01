# He goes on with the same brain, two weeks at a time (user, 2 Jan). What changed is how he learns, not what he thinks:
# 1 his mark for a day is the dollars of the whole day; 2 a day is one experience of the market, not thousands; 3 he keeps an honest count of what his own word was worth on days he had not seen, and speaks by it.
import numpy as np,pandas as pd,os,sys,json,time,pickle
from multiprocessing import Pool
import own,featm
from own import *
def step2(s,B,T,nm,lr):
    c=s.forward(B,True,s.r);e=np.clip(c[0]-T/25,-1.5,1.5);q=e.reshape(nm,-1);m_=q.mean(1,keepdims=True);e=((q-m_)+(1-s.g['rel'])*m_*min(1.,5/s.g['batches'])).ravel()/len(e);g=s.back(c,e);s.t+=1   # what all stocks share is pushed about five times a night, however many stocks there are
    for k,v in g.items(): m=s.mo[k];m[0]*=.9;m[0]+=.1*v;m[1]*=.999;m[1]+=.001*v*v;s.P[k]-=(lr*(m[0]/(1-.9**min(s.t,9999)))/(np.sqrt(m[1]/(1-.999**min(s.t,99999)))+1e-7)+(lr*s.g['dec']*s.P[k] if k[0] in 'WK' else 0)).astype('f4')
own.Brother.step=step2
def xs(com,rel,cost,sd): return np.stack([np.ones_like(rel),com/10,rel/sd,np.maximum(rel/sd-2,0),(cost-5)/5],-1)
def worthword(s):   # what his word was worth on days he had not seen: every day counts as twenty experiences, and with no evidence it is worth nothing
    sd=s.sd;A=np.diag([1/3.**2,1/2.**2,1/3.**2,1/3.**2,1/2.**2]).astype(float);p0=np.array([0,0,float(np.clip(np.mean(s.old_skill)*20,-2,4)),0,0]) if len(s.old_skill) else np.zeros(5);b=A@p0;L=np.diag([1/1.**2]+[1/.4**2]*4);z=np.array([np.log(.27/.73),0,0,0,0]);days=s.says[-25:]
    for q in days: X=xs(q[:,0],q[:,1],q[:,2],sd);w=20/len(q)/900;A+=w*X.T@X;b+=w*X.T@q[:,3]
    th=z.copy()
    if days:
        X=np.concatenate([xs(q[:,0],q[:,1],q[:,2],sd) for q in days]);y=np.concatenate([q[:,4] for q in days]);w=np.concatenate([np.full(len(q),60/len(q)) for q in days])
        for _ in range(12): p=1/(1+np.exp(-X@th));th=th-np.linalg.solve((X*(w*p*(1-p))[:,None]).T@X+L,X.T@(w*(p-y))+L@(th-z))
    s.word=(np.linalg.solve(A,b),th)
def trade2(s,D,H,V,C):
    n=D.n;held=np.full(n,-1);T=[];M=D.M;mar=s.g['margin'];th=s.th if s.th is not None else 1e9;pr=0;sure=np.zeros(n,bool)
    for m in range(M):
        out=(held>=0)&((H[:,m]<=s.g['sellat'])|(m==M-1)) if m else np.zeros(n,bool)
        for i in np.flatnonzero(out): a=held[i];buy=D.o[i,a]*(1+D.sp[i,a]/2);se=D.o[i,m]*(1-D.sp[i,m]/2);p=D.o[i,a:m+1];T.append((int(i),int(a),int(m),float(1000*(se/buy-1)-2),float(V[i,a]),float(100*(p.max()/buy-1)),float(100*(p.min()/buy-1)),float(D.cost[i,a]),float(C[i,a]),int(sure[i])));held[i]=-1
        if m<M-10:
            f=(held<0)&~out;k=f&(V[:,m]>mar);held[k]=m;sure[k]=True;f&=~k
            if pr<10:
                x=np.flatnonzero(f&(V[:,m]>th));x=x[np.argsort(-V[x,m])][:10-pr]
                if not len(x) and m%60==45 and len(T)+(held>=0).sum()<=m//60: x=np.array([int(np.where(f,V[:,m],-1e9).argmax())])
                held[x]=m;sure[x]=False;pr+=len(x)
    mx=np.sort(V[:,:M-10].max(1))[::-1];s.th=float(mx[min(6,len(mx)-1)]);return T
def mend(s,D,H,G,R,past,mix):
    r=s.r;pm=r.permutation(D.n);ha,hb=pm[:D.n//2],np.sort(pm[D.n//2:]);op=list(r.choice(past,min(len(past),s.g['old']+1),False)) if past else [];old=[]
    for x in op: dd=day(x,mix);h=s.allm(dd);old.append((dd,h)+s.targets(dd,h))
    ck=old[-1] if old else None;learn=[(x[0],x[1],x[2]) for x in old[:-1]];nr=r.permutation(ck[0].n)[:250] if ck else None
    def exam(): h=s.allm(D,hb);a_=skill(h,R[hb],True);return (a_,skill(s.allm(ck[0],nr),ck[3][nr],True)) if ck else (a_,0.)
    b0=(skill(H[hb],R[hb],True),skill(ck[1][nr],ck[3][nr],True) if ck else 0.);z=snap(s);tries=[];ok=False
    for k in range(3):
        g={} if k==0 else {q:(nudge(r,q,s.g[q]) if r.random()<.6 else s.g[q]) for q in REV}
        if k: g['lr']=g.get('lr',s.g['lr'])*.5**(k-1)
        review(s,D,H,G,R,ha,learn,g);e=exam();tries.append([round(x,4) for x in e])
        if e[0]+.5*e[1]>b0[0]+.5*b0[1]+1e-4: ok=True;s.g.update(g);break
        restore(s,z)
    return dict(before=[round(x,4) for x in b0],tries=tries,mended=ok)
def rework(a):   # before anything new: his big January days, seen now at their true size
    s,past,mix=a;big=sorted([(x['n']*x['mean'],x['d']) for x in s.log if x['mean'] is not None])[:4];out=[]
    s.old_skill=[x['skr'] for x in s.log[-12:]];s.says=[];s.fit=[((x['n']*x['mean']) if x['mean'] is not None else -40.,x['top'],x['skr']) for x in s.log]
    for v,d in big:
        if v>-100: continue
        D=day(d,mix);fill(s,mix);H=s.allm(D);G,R=s.targets(D,H);q=mend(s,D,H,G,R,[x for x in past if x!=d],mix);out.append([d,round(v)]+[q['mended'],len(q['tries'])])
    D=day(past[-1],mix);fill(s,mix);H=s.allm(D);s.sd=float((H-H.mean(0)).std())+.1;worthword(s);s.th=None;s.bank=None;return s,out
def found(s,D,R,k=14,c=300):   # which of his reasons stood with the winners against the others of the same minute, on a day he had not seen
    r=np.random.default_rng(int(D.d[-2:]));ms=np.sort(r.choice(np.arange(5,D.M-15),k,False));i=np.concatenate([r.choice(D.n,min(c,D.n),False) for _ in ms]);m=np.repeat(ms,min(c,D.n));cc=s.forward(s.gather(D,i,m),True);a,b,f=s.back(cc,np.ones(len(i)),True);nf=s.g['nf'];C=np.concatenate([a,b,f],1)*25;C=C.reshape(k,-1,C.shape[1]);C=C-C.mean(1,keepdims=True);y=np.clip(R[i,m],-60,80).reshape(k,-1);y=y-y.mean(1,keepdims=True);return (C*y[:,:,None]).mean((0,1)),np.abs(C).mean((0,1)),nf
def levels(D,R,NS,F,k=24,c=500):   # the same question to the market itself: the high third against the low third of each indicator, inside the same minute
    r=np.random.default_rng(7+int(D.d[-2:]));ms=np.sort(r.choice(np.arange(5,D.M-15),k,False));W=np.zeros((4,F));cnt=0
    for m in ms:
        i=r.choice(D.n,min(c,D.n),False);q=np.asarray(D.Q[i,t5(m)]).astype('f4');q[q==255]=np.nan;q+=r.random(q.shape)*.01;lo,hi=np.nanquantile(q,1/3,0),np.nanquantile(q,2/3,0);w=(R[i,m]>D.cost[i,m]).astype('f4')[:,None];v=(np.clip(R[i,m],-60,80)-D.cost[i,m])[:,None];h,l=q>=hi,q<=lo
        W+=np.stack([(w*h).sum(0)/np.maximum(h.sum(0),1),(w*l).sum(0)/np.maximum(l.sum(0),1),(v*h).sum(0)/np.maximum(h.sum(0),1),(v*l).sum(0)/np.maximum(l.sum(0),1)]);cnt+=1
    return W/cnt
def live2(a):
    s,d,past,mix=a;t0=time.time();r=s.r;D=day(d,mix);fill(s,mix);H=s.allm(D);com=H.mean(0)[None].repeat(D.n,0);rel=H-com;X=xs(com,rel,D.cost,s.sd);Hc=(X@s.word[0]).astype('f4');C=1/(1+np.exp(-(X@s.word[1])));V=Hc-D.cost;T=trade2(s,D,H,V,C);G,R=s.targets(D,H);net=R-D.cost;win=net>0;y=np.array([t[3] for t in T]);top=V>=np.quantile(V[:,::5],.995)
    res=dict(d=d,n=len(T),sure=sum(t[9] for t in T),mean=float(y.mean()),total=float(y.sum()),win=float((y>0).mean()),said=float(np.mean([t[8] for t in T])),top=float(net[top].mean()),sk=skill(H,R,False),skr=skill(H,R,True),base=float(net.mean()),basewin=float(win.mean()),word=[round(float(x),3) for x in s.word[0]])
    bought={t[0] for t in T};no=np.array([i for i in range(D.n) if i not in bought]);bm=V[no][:,:D.M-10].argmax(1);rn=net[no,bm];res['refused']=[int((rn>0).sum()),int((rn<=0).sum())];res['trades']=[[str(D.sy[t[0]]),t[1],t[2]]+[round(x,3) for x in t[3:]] for t in T]
    ed=np.array([0,.1,.15,.2,.25,.3,.35,.4,.45,.5,.6,.7,1.01]);bi=np.digitize(C[:,::3],ed)-1;w=win[:,::3];res['match']=[[int((bi==k).sum()),round(float(C[:,::3][bi==k].mean()),3),round(float(w[bi==k].mean()),3)] if (bi==k).any() else [0,0,0] for k in range(12)];res['found']=found(s,D,R)
    i0,m0=r.integers(0,D.n,900),r.integers(0,D.M-10,900);tp=np.argwhere(V[:,:D.M-10]>=np.quantile(V,.99));tp=tp[r.permutation(len(tp))[:600]];i,m=np.r_[i0,tp[:,0]],np.r_[m0,tp[:,1]];s.says.append(np.stack([com[i,m],rel[i,m],D.cost[i,m],np.clip(R[i,m],-90,120),win[i,m]],1).astype('f4'));s.says=s.says[-30:];worthword(s)
    res.update(mend(s,D,H,G,R,past,mix))
    for t in T[:80]: s.mem.append((d,t[0],t[1],t[3]))
    rw=np.argwhere((net>12)&(V<=s.g['margin']));
    for i,m in rw[r.permutation(len(rw))[:25]]: s.mem.append((d,int(i),int(m),float(net[i,m])))
    s.mem=s.mem[-3000:];s.bank=None;s.fit.append((res['total'],res['top'],res['skr']));s.log.append({k:res[k] for k in('d','n','mean','win','top','sk','skr','mended','tries','before')});res['secs']=round(time.time()-t0,1);return s,res
def shapes(s,ds,mix,top=3):   # the signs he drew himself over the bare minute candles: what the market looked like when they fired, and whether it paid
    nf=s.g['nf'];k=s.g['k1'];L=s.g['look1'];acc=np.zeros((3*nf,2));keep=[]
    for d in ds:
        D=day(d,mix);r=np.random.default_rng(1);ms=r.choice(np.arange(5,D.M-15),12,False);i=np.concatenate([r.choice(D.n,min(300,D.n),False) for _ in ms]);m=np.repeat(ms,len(i)//12);B=s.gather(D,i,m);c=s.forward(B,True);_,_,f=s.back(c,np.ones(len(i)),True);H=s.allm(D);_,R=s.targets(D,H);y=np.clip(R[i,m],-60,80).reshape(12,-1);y=(y-y.mean(1,keepdims=True)).ravel();F=f[:,:3*nf].reshape(12,-1,3*nf);F=(F-F.mean(1,keepdims=True)).reshape(-1,3*nf);v=(F*y[:,None]).mean(0);acc[:,0]+=v;acc[:,1]+=v>0;keep.append((B[2],c[3][0][2],F,y))
    o=np.argsort(-acc[:,0])[:top];out=[]
    for z in o:
        q=z%nf;win=[];yy=[];yl=[]
        for X,am,F,y in keep: h=np.argsort(-F[:,z])[:len(y)//10];l=np.argsort(F[:,z])[:len(y)//10];j=np.clip(am[h,q][:,None]+np.arange(k)[None],0,X.shape[1]-1);win.append(X[h][np.arange(len(h))[:,None],j]);yy+=list(y[h]);yl+=list(y[l])
        out.append(dict(pool=['last ten minutes','whole look','strongest place'][z//nf],minutes=k,look=L,days_right=int(acc[z,1]),days=len(ds),better=round(float(np.mean(yy)),2),worse=round(float(np.mean(yl)),2),picture=np.concatenate(win).mean(0).round(2).tolist()))
    return out
def main(arm,seed,lesson,new):
    os.makedirs(ST,exist_ok=True);t0=time.time();BR=os.environ['BRAINS'];q=f'{BR}/own-L{lesson-1}-{arm}{seed}-brains.pkl';P=pickle.load(open(q if os.path.exists(q) else f'{BR}/own-{arm}{seed}-brains.pkl','rb'));B,E,NM,SN=P['B'],P['E'],P['NM'],P['SN'];SY,DS,DF,DD=featm.ready();prev=dict(zip(DS[1:],DS[:-1]));a,b=new.split(':');new=[x for x in DS[1:] if a<=x<=b];past=[x for x in DS[1:] if x<=P['until']][-int(os.environ.get('KEEP','40')):];ctx=(SY,DF,DD);assert P['until']<new[0]
    with Pool(max(1,NW-1)) as p: print('days',len(p.map(prep,[(d,prev[d],ctx,E) for d in past+new],chunksize=1)),past[0],past[-1],new[0],new[-1],round(time.time()-t0),'s',flush=True)
    mix=seed if arm=='mixed' else None;r=np.random.default_rng(seed+1000*lesson);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);out=dict(arm=arm,seed=seed,lesson=lesson,days=[],F=len(NM))
    with Pool(NW) as p:
        if 'says' not in B[0].__dict__: z=p.map(rework,[(b,past,mix) for b in B],chunksize=1);B=[x[0] for x in z];out['big days']=[x[1] for x in z];print('big days looked at again',sum(len(x[1]) for x in z),'mended',sum(q[2] for x in z for q in x[1]),round(time.time()-t0),'s',flush=True)
        lead=int(np.argmax(standing(B,10)));VV=[];LV=[]
        for k,d in enumerate(new):
            z=p.map(live2,[(b,d,past+new[:k],mix) for b in B],chunksize=1);f=[x[1].pop('found') for x in z];VV.append((np.stack([np.r_[q[0][:len(NM)+len(SN)],[q[0][len(NM)+len(SN)+3*q[2]*w:len(NM)+len(SN)+3*q[2]*(w+1)].sum() for w in range(3)]] for q in f]),np.stack([q[1][:len(NM)+len(SN)] for q in f])));D=day(d,mix);R=B[lead].targets(D,B[lead].allm(D))[1];LV.append(levels(D,R,len(SN),len(NM)));x=z[lead][1]
            line=dict(d=d,leader=lead,brothers=[{q:v for q,v in y[1].items() if q!='trades'} for y in z],trades=x['trades']);B=[y[0] for y in z]
            if k%2==1: line['taught']=teach(B,r)
            lead=int(np.argmax(standing(B,8)));out['days'].append(line);print(d,'leader',line['leader'],'n',x['n'],'sure',x['sure'],'total',round(x['total']),'mean',round(x['mean'],2),'said',round(100*x['said']),'won',round(100*x['win']),'| family total',round(np.mean([v[1]['total'] for v in z])),'top',round(np.mean([v[1]['top'] for v in z]),2),'base',round(x['base'],2),round(100*x['basewin']),'skr',round(np.mean([v[1]['skr'] for v in z]),4),'mended',sum(v[1]['mended'] for v in z),'word',x['word'],round(time.time()-t0),'s',flush=True)
        out['shapes']=shapes(B[lead],new,mix)
    V=np.stack([v[0] for v in VV]);S=np.stack([v[1] for v in VV]);W=np.stack(LV);fam=V.mean(1);t=fam.mean(0)/(fam.std(0)/np.sqrt(len(fam))+1e-6);NN=NM+['set-up '+x for x in SN]+GROUPS[10:];out['reasons']=[dict(f=NN[q],v=round(float(fam[:,q].mean()),4),t=round(float(t[q]),2),days=int((fam[:,q]>0).sum()),size=round(float(S[:,:,q].mean()),3) if q<S.shape[2] else None,win_high=round(float(W[:,0,q].mean()),3) if q<len(NM) else None,win_low=round(float(W[:,1,q].mean()),3) if q<len(NM) else None,usd_high=round(float(W[:,2,q].mean()),2) if q<len(NM) else None,usd_low=round(float(W[:,3,q].mean()),2) if q<len(NM) else None,high_days=int((W[:,0,q]>W[:,1,q]).sum()) if q<len(NM) else None) for q in range(len(NN))]
    json.dump(out,open(f'{RES}/own-L{lesson}-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
    for b in B: b.bank=None
    pickle.dump(dict(B=B,E=E,NM=NM,SN=SN,until=new[-1]),open(f'{RES}/own-L{lesson}-{arm}{seed}-brains.pkl','wb'))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4])
