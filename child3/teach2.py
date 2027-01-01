# Lesson 1 again, as the user agreed (1 Jan): 1 the loser beside a winner that costs the same and moves the same, so only direction is left; 2 two opinions, which stock and which time, and he enters only when both agree; 3 then the losers he rightly refused are studied too.
# Every trading week is decided by a child that has not studied that week.
import numpy as np,pandas as pd,sys,os,json,time
import brainm,featm
from brainm import *
from lesson import within
from teach import Pupil,Data,pairstep,SH,split,audit
def dm(x,g): return x-pd.DataFrame(x).groupby(g).transform('mean').values.reshape(x.shape)
def near(D,i,r,c=16):   # the most alike in cost and movement among some stocks of the same minute
    u=D.g0[i]+(r.random((c,len(i)))*D.gn[i]).astype(int);q=np.abs(D.like[u]-D.like[i][None]).sum(2);q[u==i[None]]=999;return u,q
class Stock(Pupil):   # the opinion on the stock: how much better or worse than the others of its minute
    def read(s,j,lr):
        for a in range(0,len(j),1024): k=j[a:a+1024];X=s.x(k);[N.step(X,s.D.TR[k],s.D.B[k],lr) for N in s.nets]
    def skill(s,k): P,_=s.think(k);P=dm(P,s.D.g[k]);y=s.D.TR[k];return float(np.mean([np.corrcoef(P[:,w],y[:,w])[0,1] for w in SH]))+s.twins(k,P)
    def twins(s,k,P=None):   # two stocks alike in spread and movement: does he pick the one that did better? 0.5 is luck; returned minus 0.5
        D=s.D
        if P is None: P,_=s.think(k)
        return twin(D,k,P[:,16])-.5
    def contrast(s,err,n,lr):
        D=s.D
        for a in range(0,n,512):
            i=s.r.choice(err,512);u,q=near(D,i,s.r);df=np.abs(D.yc[u,18]-D.yc[i,18][None])+np.abs(D.yc[u,16]-D.yc[i,16][None]);df[(q>14)|~D.allow[u]]=-1;z=df.argmax(0);ok=df[z,np.arange(len(i))]>3
            if ok.sum()<50: continue
            i,k=i[ok],u[z,np.arange(len(z))][ok];XA,XB=s.x(i),s.x(k);DD=D.T[i]-D.T[k];[pairstep(N,XA,XB,DD,lr) for N in s.nets]
def twin(D,k,p,w=16):
    f=np.full(len(D.d),np.nan,'f4');f[k]=p;r=np.random.default_rng(5);i=r.choice(k,min(len(k),60000),False);u,q=near(D,i,r,12);q=np.where(np.isfinite(f[u]),q,999);z=q.argmin(0);a=np.arange(len(i));ok=q[z,a]<=8;i,j=i[ok],u[z,a][ok];dy=D.yc[i,w]-D.yc[j,w];df=f[i]-f[j];m=(dy!=0)&(df!=0);return float((np.sign(dy[m])==np.sign(df[m])).mean())
def clock(D,rows,ask):   # the opinion on the time: what the average stock of this minute will give; few days, so a plain and humble model that examines itself on days kept aside
    g=np.unique(D.g[rows]);gi=np.searchsorted(D.mg,g);X=D.mX[gi];Y=D.mY[gi];d=g//1000;best=(9e9,1e4);mu,sd=X.mean(0),X.std(0)+.05;Z=(X-mu)/sd;my=Y.mean(0);K=Z@Z.T
    for lam in(1e3,1e4,1e5,1e6):
        e=0
        for f in range(4):
            u=np.unique(d);h=np.isin(d,u[f::4]);A=np.linalg.solve(K[np.ix_(~h,~h)]+lam*np.eye((~h).sum()),Y[~h]-Y[~h].mean(0));e+=(((K[np.ix_(h,~h)]@A+Y[~h].mean(0))-Y[h])[:,SH]**2).sum()
        if e<best[0]: best=(e,lam)
    A=np.linalg.solve(K+best[1]*np.eye(len(K)),Y-my);ga=np.searchsorted(D.mg,D.g[ask]);u,inv=np.unique(ga,return_inverse=True);return (((D.mX[u]-mu)/sd)@Z.T@A+my)[inv].astype('f4')
def first(D,k,yes,P):   # one trade a stock a day: his first yes; a stock he never took is counted once, at its first moment
    w=P.argmax(1);f=pd.DataFrame(dict(k=k,d=D.d[k],s=D.sn[k],yes=yes,w=w,p=P.max(1)));f['y']=D.Y[k,w];tr=f[f.yes].groupby(['d','s'],sort=False).head(1);nv=f[~f.groupby(['d','s']).yes.transform('any')].groupby(['d','s'],sort=False).head(1);return tr,nv
def count(tr,nv,days):
    A,B,C,E=(tr.y>0).sum(),(tr.y<=0).sum(),(nv.y>0).sum(),(nv.y<=0).sum();by=tr.groupby('d').y.sum();t10=tr.sort_values('p',ascending=False).groupby('d').head(10)
    return dict(accepted_winners=int(A),accepted_losers=int(B),refused_winners=int(C),refused_losers=int(E),win_pct=round(100*A/max(A+B,1),1),all_win_pct=round(100*(A+C)/max(A+B+C+E,1),1),per_trade=round(float(tr.y.mean()),2) if len(tr) else None,total=round(float(tr.y.sum())),avg_win=round(float(tr.y[tr.y>0].mean()),1) if A else None,avg_loss=round(float(tr.y[tr.y<=0].mean()),1) if B else None,winning_days=int((by>0).sum()),days=days,ten_a_day=dict(n=len(t10),win=round(100*float((t10.y>0).mean()),1),per_trade=round(float(t10.y.mean()),2),total=round(float(t10.y.sum()))) if len(t10) else None)
GA,GB=[0,.5,.7,.85],[.5,.7,.8,.9,.95,.98,.99]
def cutpoints(D,H,two):   # where he says yes: chosen from forecasts on weeks he had not studied; he must go on trading, at least five stocks a day
    best=(-9e9,None);S=np.concatenate([h['s'] for h in H]);C=np.concatenate([h['c'] for h in H]);rk=np.concatenate([h['r'] for h in H]);k=np.concatenate([h['k'] for h in H]);P=S+C;nd=len(np.unique(D.d[k]));cm=C[:,16]
    for a in (GA if two else [0]):
        for b in GB:
            ca=np.quantile(cm,a) if a else -9e9;cb=np.quantile(rk if two else P.max(1),b);yes=(cm>=ca)&((rk if two else P.max(1))>=cb);tr,_=first(D,k,yes,P)
            if len(tr)<5*nd: continue
            q=tr.groupby('d').y.agg(['sum','size']);m=tr.y.mean();se=np.sqrt(((q['sum']-m*q['size'])**2).sum())/len(tr)
            if m-.5*se>best[0]: best=(m-.5*se,(float(ca),float(cb),a,b,round(float(m),2),len(tr)))
    return best[1]
def main(mo,arm,seed):
    t0=time.time();SY,DS,DF,DD=featm.ready();prev=dict(zip(DS[1:],DS[:-1]));ds=[x for x in DS[1:] if x[:7]==mo];E,(Q,Y,_,S,M)=month(ds,prev,(SY,DF,DD),None,False,3);D=Data();D.Q,D.S,D.M=Q,S,M;D.d=pd.factorize(M.d)[0];D.t=M.t.values;D.g=D.d*1000+D.t;D.NM,D.SN=brainm.NMS;D.F=Q.shape[1];D.sn=pd.factorize(M.s)[0];r=np.random.default_rng(seed)
    if arm=='mixed': n=len(Q);o=np.lexsort((r.random(n),D.g));b=np.argsort(D.g,kind='stable');Y=Y.copy();Y[b]=Y[o]
    D.Y=Y;D.yc=np.clip(Y,-60,80);D.T=D.yc/25;D.TR=dm(D.T,D.g).astype('f4');D.B=(Y>0).astype('f4');D.mg,ix,inv,ct=np.unique(D.g,return_index=True,return_inverse=True,return_counts=True);D.g0=ix[inv];D.gn=ct[inv];D.mk=np.array([k.startswith(('SPY','QQQ','story: all stocks')) or k=='story: weekday' for k in D.NM]);IX={k:z for z,k in enumerate(D.NM)};lk=[IX[k] for k in('story: spread','story: daily adr','1m: ATR %','5m: ATR %')];D.like=Q[:,lk].astype('i2');D.like[D.like==255]=16
    D.mX=np.stack([LZ[Q[a:a+c]].mean(0) for a,c in zip(ix,ct)]);D.mY=np.stack([D.yc[a:a+c].mean(0) for a,c in zip(ix,ct)]);wk=pd.to_datetime(M.d).dt.isocalendar().week.values;uw=pd.unique(wk);wi=pd.factorize(wk)[0];nw=len(uw);print(arm,seed,len(Q),round(time.time()-t0),flush=True);out=dict(arm=arm,seed=seed,weeks=[],total={});J={}
    def ranks(p,g): return pd.Series(p).groupby(g).rank(pct=True).values
    def opinion(mdl,rows,ask):   # in dollars: the stock against its minute, plus the minute
        p,_=mdl.think(ask);p=dm(p,D.g[ask]).astype('f4');c=clock(D,rows,ask);return dict(s=p,c=c,r=ranks((p+c).max(1),D.g[ask]),k=ask)
    for q in range(nw-3,nw):
        te=np.flatnonzero(wi==q);oth=[z for z in range(nw) if z!=q and len(np.unique(D.d[wi==z]))>=2];rows=np.flatnonzero(np.isin(wi,oth));IN={};H={n:[] for n in('plain','twins','refused')};err=[];ref=[];refw=[]
        for z in oth:
            kz=np.flatnonzero(wi==z);rz=np.flatnonzero(np.isin(wi,[v for v in oth if v!=z]));a=Pupil(D,seed+50).study(rz);p,_=a.think(kz);H['plain'].append(dict(s=p,c=np.zeros_like(p),r=ranks(p.max(1),D.g[kz]),k=kz));y=Y[kz,p.argmax(1)];R=ranks(p.max(1),D.g[kz]);ye=R>=.85;err.append(kz[(ye&(y<=0))|(~ye&(y>8))]);ref.append(kz[~ye&(y<=0)]);refw.append(kz[~ye&(y>8)])
        for z in oth:
            kz=np.flatnonzero(wi==z);rz=np.flatnonzero(np.isin(wi,[v for v in oth if v!=z]))
            for n,e in(('twins',err),('refused',err+ref)): H[n].append(opinion(Stock(D,seed+60).study(rz,np.concatenate(e)),rz,kz))
        E1,E2=np.concatenate(err),np.concatenate(err+ref);F={};a=Pupil(D,seed+70).study(rows);p,_=a.think(te);F['plain']=dict(s=p,c=np.zeros_like(p),r=ranks(p.max(1),D.g[te]),k=te);mod={}
        for n,e in(('twins',E1),('refused',E2)): mod[n]=Stock(D,seed+70).study(rows,e);F[n]=opinion(mod[n],rows,te)
        line=dict(week=f'{ds[D.d[te[0]]]}..{ds[D.d[te[-1]]]}');
        for n,h,two in(('0 as he was','plain',False),('1 twins','twins',False),('1+2 twins and two opinions','twins',True),('1+2+3 and the losers he refused','refused',True)):
            f=F[h];P=f['s']+f['c'];g=D.g[te];pm=P.max(1)   # he goes on trading every day: in each minute his best stock; the opinion on the time compares this minute with the seventy before it
            yes=pm>=pd.Series(pm).groupby(g).transform('max').values-1e-9
            if two: u,fi=np.unique(g,return_index=True);cm=pd.Series(f['c'][fi,16]);ok=(cm>=cm.shift().rolling(70,min_periods=10).quantile(.6)).values|(np.arange(len(u))<10);yes&=ok[np.searchsorted(u,g)]
            tr,nv=first(D,te,yes,P);J.setdefault(n,[]).append((tr,nv));w_=tr.w.values;kk=tr.k.values;avg=np.array([D.Y[D.g0[x]:D.g0[x]+D.gn[x],v].mean() for x,v in zip(kk,w_)]);cost=2+10*D.M.sp.values[kk];cav=np.array([2+10*D.M.sp.values[D.g0[x]:D.g0[x]+D.gn[x]].mean() for x in kk])
            line[n]=dict(count(tr,nv,len(np.unique(D.d[te]))),random_same_minute=round(float(avg.mean()),2),before_cost=round(float((tr.y+cost).mean()),2),random_before_cost=round(float((avg+cav).mean()),2),days=len(np.unique(D.d[te])),same_minute=round(within(f['s'][:,16],Y[te,16]>0,D.g[te]),4),twins=round(twin(D,te,f['s'][:,16]),4),trades=[[int(D.d[x]),M.s[x],int(D.t[x]),int(v),round(float(y),1),round(float(cs),1),round(float(av),1)] for x,v,y,cs,av in zip(kk,w_,tr.y,cost,avg)])
            pr={k_:v_ for k_,v_ in line[n].items() if k_!='trades'}
            print(line['week'],n,pr,round(time.time()-t0),flush=True)
        # what the refused losers taught: against winners alike in cost and movement, on the weeks he studied, and whether it held in the week he did not
        def tw(k0):
            r5=np.random.default_rng(7);b=k0[Y[k0,16]<=0];i=r5.choice(b,min(len(b),30000),False);u,qq=near(D,i,r5);qq=np.where((Y[u,16]>0)&np.isin(u,k0),qq,999);z=qq.argmin(0);ok=qq[z,np.arange(len(i))]<=8;a_,c_=Q[i[ok]].astype('f4'),Q[u[z,np.arange(len(z))][ok]].astype('f4');a_[a_==255]=np.nan;c_[c_==255]=np.nan;x=a_-c_;dd=D.d[i[ok]];m=np.stack([np.nanmean(x[dd==v],0) for v in np.unique(dd)]);m=np.nan_to_num(m);return m.mean(0)/(m.std(0)/np.sqrt(len(m))+.05),m.mean(0),len(x)
        t1,d1,n1=tw(np.concatenate(ref+refw));t2,d2,n2=tw(te);o=np.argsort(-abs(t1))[:30];line['loser against its twin winner']=dict(pairs=n1,repeat=round(float((np.sign(t1[o])==np.sign(t2[o])).mean()),2),signs=[[D.NM[z],round(float(d1[z]),2),round(float(t1[z]),1),round(float(d2[z]),2),round(float(t2[z]),1)] for z in o]);out['weeks'].append(line)
    for n,v in J.items(): out['total'][n]=count(pd.concat([a for a,_ in v]),pd.concat([b for _,b in v]),sum(w[n]['days'] for w in out['weeks']))
    print(json.dumps(out['total']),flush=True);json.dump(out,open(f"{os.environ.get('RES','resm')}/teach2-{mo}-{arm}{seed}.json",'w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
if __name__=='__main__': os.makedirs(os.environ.get('RES','resm'),exist_ok=True);main(sys.argv[1],sys.argv[2],int(sys.argv[3]))
