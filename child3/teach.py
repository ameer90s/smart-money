# The user's way (1 Jan): he trades three weeks without stopping himself, then the results are reviewed with him and he is taught four things, each with its reasons:
# 1 telling the winner from the loser  2 winners he refused  3 losers he accepted  4 losers he rightly refused.  Then: did the teaching help on a week he has not studied?
import numpy as np,pandas as pd,sys,os,json,time
import brainm,featm
from brainm import *
from lesson import within
SH=[4,6,16,17,18]
def pairstep(N,XA,XB,D,lr,drop=.2,dec=3e-4):   # two stocks of the same minute: the distance between his two forecasts should be the distance between their dollars
    X=np.concatenate([XA,XB]);X=X*((N.r.random((1,X.shape[1]))>drop)/(1-drop)).astype('f4');a=N.f(X,True);n=len(XA);K=D.shape[1];e=np.clip(a[-1][:n,:K]-a[-1][n:,:K]-D,-1.5,1.5)/n;z=np.zeros((n,K),'f4');g=np.concatenate([np.c_[e,z],np.c_[-e,z]]).astype('f4');gW=[];gb=[]
    for i in range(len(N.W)-1,-1,-1):
        gW.append(a[i].T@g);gb.append(g.sum(0))
        if i: g=(g@N.W[i].T)*(a[i]>0)
    N.t+=1;k=len(N.W)
    for i,(P,q,m) in enumerate(zip(N.W+N.b,gW[::-1]+gb[::-1],N.m)): m[0]*=.9;m[0]+=.1*q;m[1]*=.999;m[1]+=.001*q*q;P-=(lr*(m[0]/(1-.9**min(N.t,9999)))/(np.sqrt(m[1]/(1-.999**min(N.t,99999)))+1e-7)).astype('f4');P-=(lr*dec*P if i<k else 0)
class Pupil:
    def __init__(s,D,seed,gain=None): s.D=D;s.r=np.random.default_rng(seed);s.seed=seed;s.nets=[Net([D.F+D.S.shape[1],192,64,NEX*2],seed*10+i) for i in range(3)];s.gain=np.ones(D.F,'f4') if gain is None else gain.astype('f4');s.gain=s.gain*np.where(D.mk,.3,1).astype('f4')   # what is the same for every stock counts as days, not as trades
    def x(s,k): return np.concatenate([LZ[s.D.Q[k]]*s.gain,s.D.S[k]*2.],1).astype('f4')
    def think(s,k):
        P=np.empty((len(k),NEX),'f4');B=P.copy()
        for a in range(0,len(k),20000): X=s.x(k[a:a+20000]);o=sum(N.f(X) for N in s.nets)/3;P[a:a+20000]=o[:,:NEX]*25;B[a:a+20000]=1/(1+np.exp(-np.clip(o[:,NEX:],-20,20)))
        return P,B
    def skill(s,k): P,_=s.think(k);y=s.D.yc[k];return float(np.mean([np.corrcoef(P[:,w],y[:,w])[0,1] for w in SH]))
    def read(s,j,lr):
        for a in range(0,len(j),1024): k=j[a:a+1024];X=s.x(k);[N.step(X,s.D.T[k],s.D.B[k],lr) for N in s.nets]
    def contrast(s,err,n,lr):   # his mistake beside its opposite in the same minute
        D=s.D
        for a in range(0,n,512):
            i=s.r.choice(err,512);g=D.g0[i];u=g+(s.r.random((4,512))*D.gn[i]).astype(int);df=abs(D.yc[u,18]-D.yc[i,18][None]);k=u[df.argmax(0),np.arange(512)];ok=D.allow[k];i,k=i[ok],k[ok]
            if len(i)<50: continue
            XA,XB=s.x(i),s.x(k);DD=D.T[i]-D.T[k];[pairstep(N,XA,XB,DD,lr) for N in s.nets]
    def study(s,rows,err=None,maxp=6,lr=5e-4):   # he examines himself on days he keeps aside and goes back to the moment he understood best
        D=s.D;days=np.unique(D.d[rows]);hold=days[s.r.permutation(len(days))[:max(1,len(days)//5)]];h=np.isin(D.d[rows],hold);tr,te=rows[~h],rows[h];D.allow=np.zeros(len(D.d),bool);D.allow[tr]=True;best=(-9,None,0);log=[]
        for z in range(maxp*2):
            s.read(s.r.choice(tr,len(tr)//2,False),lr)
            if err is not None: e=err[np.isin(err,tr)];s.contrast(e,len(tr)//4,lr)
            v=s.skill(te);log.append(round(v,4))
            if v>best[0]: best=(v,[[p.copy() for p in N.W+N.b] for N in s.nets],z+1)
            elif z+1-best[2]>=3: break
        for N,w in zip(s.nets,best[1]): k=len(N.W);N.W=w[:k];N.b=w[k:]
        s.log=(log,best[2]);return s
    def why(s,k,w):   # how much each indicator pushed his forecast, in dollars
        G=np.zeros((len(k),s.D.F),'f4')
        for a in range(0,len(k),8000):
            X=s.x(k[a:a+8000]);ww=w[a:a+8000]
            for N in s.nets: h=N.f(X,True);q=N.W[2][:,ww].T*(h[2]>0);q=(q@N.W[1].T)*(h[1]>0);G[a:a+8000]+=((q@N.W[0].T)*X*25/3)[:,:s.D.F]
        return G
class Data: pass
def tday(v,d):   # dollars per day, so one busy day counts once
    q=pd.Series(v).groupby(d).sum().values;return float(q.sum()/np.sqrt((q*q).sum()+1e-9))
def audit(s,rows,P):   # which of his reasons were right and which misled him: did the stocks a reason pushed up beat the others of the same minute?
    D=s.D;k=rows if len(rows)<=60000 else np.sort(s.r.choice(rows,60000,False));w=P[k].argmax(1);G=s.why(k,w);y=D.yc[k,w];g=D.g[k];gy=y-pd.Series(y).groupby(g).transform('mean').values;G-=pd.DataFrame(G).groupby(g).transform('mean').values;V=G*gy[:,None];dd=D.d[k];u,di=np.unique(dd,return_inverse=True);q=np.stack([np.bincount(di,V[:,f],len(u)) for f in range(D.F)],1);t=q.sum(0)/np.sqrt((q*q).sum(0)+1e-9);return t,np.abs(G).mean(0),(q>0).mean(0)
def table(D,k,P,B,yes):
    w=P.argmax(1);y=D.Y[k,w];win=y>0;r=lambda m:dict(n=int(m.sum()),mean=round(float(y[m].mean()),2) if m.any() else None)
    o=dict(accepted_winners=r(yes&win),accepted_losers=r(yes&~win),refused_winners=r(~yes&win),refused_losers=r(~yes&~win),accepted_mean=round(float(y[yes].mean()),2) if yes.any() else None,refused_mean=round(float(y[~yes].mean()),2),win_accepted=round(float(win[yes].mean()),3) if yes.any() else None,win_refused=round(float(win[~yes].mean()),3),same_minute=round(within(P[:,16],D.Y[k,16]>0,D.g[k]),4),skill=round(float(np.mean([np.corrcoef(P[:,z],D.yc[k][:,z])[0,1] for z in SH])),4))
    for q in(.01,.001):
        m=P.max(1)>=np.quantile(P.max(1),1-q);by=pd.Series(y[m]).groupby(D.d[k][m]).agg(['sum','size']);b=by['sum'].nlargest(1).index;o[f'best {q*100:g}%']=dict(n=int(m.sum()),mean=round(float(y[m].mean()),2),win=round(float(win[m].mean()),3),days=len(by),without_best_day=round(float(by.drop(b)['sum'].sum()/max(by.drop(b)['size'].sum(),1)),2))
    return o
def split(D,a,b):   # what really differed between two groups, in levels of 0 to 31, judged day by day against the other group of the same day
    A=D.Q[a].astype('f4');A[A==255]=np.nan;C=D.Q[b].astype('f4');C[C==255]=np.nan;da,db=D.d[a],D.d[b];R=[]
    for x in np.intersect1d(np.unique(da),np.unique(db)):
        i,j=da==x,db==x
        if i.sum()>=5 and j.sum()>=5: R.append(np.nanmean(A[i],0)-np.nanmean(C[j],0))
    R=np.nan_to_num(np.array(R));t=R.mean(0)/(R.std(0)/np.sqrt(len(R))+.15);o=np.argsort(-abs(t));return [dict(f=D.NM[z],dif=round(float(R[:,z].mean()),1),t=round(float(t[z]),1),same_way=round(float((np.sign(R[:,z])==np.sign(R[:,z].mean())).mean()),2)) for z in o[:25]],len(R)
def main(mo,arm,seed):
    t0=time.time();SY,DS,DF,DD=featm.ready();prev=dict(zip(DS[1:],DS[:-1]));ds=[x for x in DS[1:] if x[:7]==mo];E,(Q,Y,_,S,M)=month(ds,prev,(SY,DF,DD),None,False,3);D=Data();D.Q=Q;D.S=S;D.M=M;D.d=pd.factorize(M.d)[0];D.t=M.t.values;D.g=D.d*1000+D.t;D.NM,D.SN=brainm.NMS;D.F=Q.shape[1];r=np.random.default_rng(seed)
    if arm=='mixed': n=len(Q);o=np.lexsort((r.random(n),D.g));b=np.argsort(D.g,kind='stable');Y=Y.copy();Y[b]=Y[o]
    D.Y=Y;D.yc=np.clip(Y,-60,80);D.T=D.yc/25;D.B=(Y>0).astype('f4');u,ix,inv,ct=np.unique(D.g,return_index=True,return_inverse=True,return_counts=True);assert (np.diff(D.g)>=0).all();D.g0=ix[inv];D.gn=ct[inv];D.mk=np.array([k.startswith(('SPY','QQQ','story: all stocks')) or k=='story: weekday' for k in D.NM]);wk=pd.to_datetime(M.d).dt.isocalendar().week.values;uw=pd.unique(wk);out=dict(month=mo,arm=arm,seed=seed,n=len(Q),weeks=[sorted(set(M.d[wk==w]))[0]+'..'+sorted(set(M.d[wk==w]))[-1] for w in uw]);wi=pd.factorize(wk)[0];nw=len(uw);print(out,round(time.time()-t0),flush=True)
    # A: the first days are school; then three weeks of trading, every day decided before it is known, and compared every night
    days=np.unique(D.d);start=np.unique(D.d[wi==nw-3])[0];row=lambda x:np.flatnonzero(D.d==x);s=Pupil(D,seed);s.study(np.flatnonzero(D.d<start));out['school']=dict(days=int(start),self_exam=s.log);P=np.zeros(Y.shape,'f4');B=P.copy();chance=np.full(len(Q),np.nan);hist=[];trades=[];G=None
    for x in days[days>=start]:
        k=row(x);P[k],B[k]=s.think(k);w=P[k].argmax(1);c=B[k][np.arange(len(k)),w]
        if hist: hp=np.concatenate([h[0] for h in hist[-5:]]);hy=np.concatenate([h[1] for h in hist[-5:]]);e=np.quantile(hp,np.r_[np.linspace(0,.9,10),.95,.98,.99,.995,1]);bn=np.clip(np.searchsorted(e,hp,'right')-1,0,13);mv=np.array([hy[bn==z].mean() if (bn==z).any() else hy.mean() for z in range(14)]);chance[k]=mv[np.clip(np.searchsorted(e,c,'right')-1,0,13)]
        else: chance[k]=c
        hist.append((c,Y[k,w]>0));old=np.flatnonzero(D.d<x);s.read(s.r.permutation(np.r_[k,s.r.choice(old,len(k))]),2e-4)
    k=np.flatnonzero(D.d>=start);Pk,Bk=P[k],B[k];w=Pk.argmax(1);y=Y[k,w];best=Pk.max(1);yes=best>0;out['trading']=dict(all=table(D,k,Pk,Bk,yes),weeks=[table(D,k[wi[k]==z],Pk[wi[k]==z],Bk[wi[k]==z],yes[wi[k]==z]) for z in range(nw-3,nw)],said=round(float(Bk[np.arange(len(k)),w][yes].mean()),3),corrected=round(float(np.nanmean(chance[k][yes])),3),real=round(float((y[yes]>0).mean()),3),per_day=[int(yes[D.d[k]==x].sum()) for x in np.unique(D.d[k])])
    # one trade a stock a day: the first time he said yes
    f=pd.DataFrame(dict(k=k,d=D.d[k],s=M.s.values[k],y=y,yes=yes,w=w,p=best,c=chance[k]));tr=f[f.yes].groupby(['d','s'],sort=False).head(1);out['trades']=dict(n=len(tr),mean=round(float(tr.y.mean()),2),win=round(float((tr.y>0).mean()),3),sum=round(float(tr.y.sum())),by_week=[[int((wi[tr.k]==z).sum()),round(float(tr.y[wi[tr.k]==z].mean()),2)] for z in range(nw-3,nw)],exits=tr.w.map(lambda z:EXN[z]).value_counts().head(5).to_dict());tp=tr.sort_values('p',ascending=False).groupby('d').head(10);out['ten_a_day']=dict(n=len(tp),mean=round(float(tp.y.mean()),2),win=round(float((tp.y>0).mean()),3),by_week=[round(float(tp.y[wi[tp.k]==z].mean()),2) for z in range(nw-3,nw)])
    # B: the review, four groups, with reasons. Trades: first yes of a stock in a day. Refusals: stocks he never said yes to that day, at their first moment
    never=f[~f.groupby(['d','s']).yes.transform('any')].groupby(['d','s'],sort=False).head(1);grp={'accepted winners':tr.k[tr.y>0].values,'accepted losers':tr.k[tr.y<=0].values,'refused winners':never.k[never.y>0].values,'refused losers':never.k[never.y<=0].values};rv={}
    for nm,kk in grp.items():
        if not len(kk): rv[nm]=dict(n=0);continue
        kk=np.sort(s.r.choice(kk,min(len(kk),6000),False));ww=P[kk].argmax(1);g=s.why(kk,ww);m=g.mean(0);o=np.argsort(-m);b,ws=M.best.values[kk],M.worst.values[kk];yy=Y[kk,ww];rv[nm]=dict(n=int(len(grp[nm])),mean=round(float(yy.mean()),2),spread=round(float(np.median(M.sp.values[kk])),2),price=round(float(np.median(M.e.values[kk])),1),minute=round(float(np.median((D.t[kk]+1)*5-330))),best=round(float(np.median(b)),2),worst=round(float(np.median(ws)),2),never_rose_1=round(float((b<1).mean()),3),rose_then_fell=round(float(((b>=1)&(yy<=0)).mean()),3),lost_to_cost_only=round(float(((yy<=0)&(yy+2+10*M.sp.values[kk]>0)).mean()),3),pushed_yes=[[D.NM[z],round(float(m[z]),2)] for z in o[:12]],pushed_no=[[D.NM[z],round(float(m[z]),2)] for z in o[::-1][:12]],setups=[[D.SN[z],round(float(S[kk,z].mean()),3)] for z in np.argsort(-S[kk].mean(0))[:6]])
    out['review']=rv
    for nm,a,b in(('accepted: losers against winners','accepted losers','accepted winners'),('refused: winners against losers','refused winners','refused losers')):
        if min(len(grp[a]),len(grp[b]))>50: out[nm]=split(D,grp[a],grp[b])
    t,sz,sh=audit(s,k,P);big=sz>=np.quantile(sz,.6);o=np.argsort(t);out['reasons that misled him']=[[D.NM[z],round(float(t[z]),1),round(float(sz[z]),2),round(float(sh[z]),2)] for z in o if big[z]][:20];out['reasons that were right']=[[D.NM[z],round(float(t[z]),1),round(float(sz[z]),2),round(float(sh[z]),2)] for z in o[::-1] if big[z]][:20];out['reason_counts']=[int((t[big]<-2).sum()),int((t[big]>2).sum()),int(big.sum())];print(json.dumps(out['trading']),out['trades'],round(time.time()-t0),flush=True)
    # D: did teaching help? For each week: the others are studied, plainly and with the teaching; then he is asked about the week he did not study
    res=[]
    for q in range(nw):
        te=np.flatnonzero(wi==q)
        if len(np.unique(D.d[te]))<2: continue
        oth=[z for z in range(nw) if z!=q and len(np.unique(D.d[wi==z]))>=2];err=[];ts=[]
        for z in oth:   # his mistakes and his reasons, found without ever touching the asked week
            a=Pupil(D,seed+50).study(np.flatnonzero(np.isin(wi,[v for v in oth if v!=z])));kz=np.flatnonzero(wi==z);p,_=a.think(kz);pf=np.zeros(Y.shape,'f4');pf[kz]=p;ww=p.argmax(1);yy=Y[kz,ww];ye=p.max(1)>=np.quantile(p.max(1),.9);err.append(kz[(ye&(yy<=0))|(~ye&(yy>10))]);t_,_,_=audit(a,kz,pf);ts.append(t_)
        rows=np.flatnonzero(np.isin(wi,oth));err=np.concatenate(err);T=np.array(ts);tt=T.sum(0)/np.sqrt(len(T));gain=np.clip(1+.25*tt,.5,1.5);line=dict(week=out['weeks'][q])
        for nm,ge,er in(('plain',None,None),('pairs',None,err),('reasons',gain,None),('taught',gain,err)):
            a=Pupil(D,seed+70,ge).study(rows,er);p,b_=a.think(te);line[nm]=dict(table(D,te,p,b_,p.max(1)>=np.quantile(p.max(1),.9)),self_exam=a.log)
        pf=np.zeros(Y.shape,'f4');pf[te]=p;t2,_,_=audit(a,te,pf);line['reason audit repeats']=round(float(np.corrcoef(tt,t2)[0,1]),3);res.append(line);print(line['week'],{z:(line[z]['same_minute'],line[z]['skill'],line[z]['best 1%']['mean'],line[z]['accepted_mean'],line[z]['refused_mean']) for z in('plain','pairs','reasons','taught')},line['reason audit repeats'],round(time.time()-t0),flush=True)
    out['progress']=res;json.dump(out,open(f"{os.environ.get('RES','resm')}/teach-{mo}-{arm}{seed}.json",'w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
if __name__=='__main__': os.makedirs(os.environ.get('RES','resm'),exist_ok=True);main(sys.argv[1],sys.argv[2],int(sys.argv[3]))
