# causal indicators and swings for many stock-days at once: the value at column t uses columns 0..t only
import numpy as np,pandas as pd
CH=['RSI','MACD hist','Bollinger place','Bollinger width','ADX','ATR','Stochastic','MFI']
def ew(X,a):
    R=np.empty_like(X);R[:,0]=X[:,0]
    for t in range(1,X.shape[1]): R[:,t]=R[:,t-1]+a*(X[:,t]-R[:,t-1])
    return R
def roll(X,n,f):
    R=np.empty_like(X)
    for t in range(X.shape[1]): R[:,t]=f(X[:,max(0,t-n+1):t+1],1)
    return R
def ind7(h,l,c,v,unit):   # unit: usual daily range in price
    P=np.c_[c[:,:1],c[:,:-1]];d=c-P;u=ew(np.maximum(d,0),1/14);w=ew(np.maximum(-d,0),1/14);R={'RSI':100*u/np.maximum(u+w,1e-12)};U=unit[:,None]
    m=roll(c,20,np.mean);s=roll(c,20,np.std);R['Bollinger place']=(c-m)/np.maximum(2*s,1e-9*c);R['Bollinger width']=4*s/U
    hh=roll(h,14,np.max);ll=roll(l,14,np.min);R['Stochastic']=(c-ll)/np.maximum(hh-ll,1e-9*c);M=ew(c,2/13)-ew(c,2/27);R['MACD hist']=(M-ew(M,.2))/U;R['MACD']=M/U
    tr=np.maximum(h-l,np.maximum(abs(h-P),abs(l-P)));a=ew(tr,1/14);R['ATR']=a/U;ph=np.c_[h[:,:1],h[:,:-1]];pl=np.c_[l[:,:1],l[:,:-1]];up=h-ph;dn=pl-l;p=ew(np.where((up>dn)&(up>0),up,0),1/14)/np.maximum(a,1e-9*c);q=ew(np.where((dn>up)&(dn>0),dn,0),1/14)/np.maximum(a,1e-9*c);R['DI']=p-q;R['ADX']=ew(abs(p-q)/np.maximum(p+q,1e-9),1/14)
    for n in(9,20,50): e=ew(c,2/(n+1));R[f'over EMA{n}']=(c-e)/U;R[f'EMA{n} slope']=(e-np.c_[e[:,:1],e[:,:1],e[:,:1],e[:,:-3]])/U
    tp=(h+l+c)/3;dt=np.c_[np.zeros((len(c),1)),np.diff(tp,axis=1)];A=roll(np.where(dt>0,tp*v,0),14,np.sum);B=roll(np.where(dt<0,tp*v,0),14,np.sum);R['MFI']=A/np.maximum(A+B,1e-9);sv=roll(v,20,np.sum);R['OBV slope']=roll(np.sign(d)*v,20,np.sum)/np.maximum(sv,1);R['volume now']=np.log((roll(v,3,np.mean)+1)/(sv/20+1));return R
def swing7(h,l,c,unit,w=2):
    n,T=c.shape;U=unit;N=np.full(n,np.nan);H1=N.copy();H0=N.copy();Ls=[N.copy() for _ in range(5)];tl=np.zeros(n);th=np.zeros(n);O={k:np.full((n,T),np.nan) for k in('higher high','higher low','over last high','over last low','low against before','high against before','since low','since high','touches of low','low taken back','rising lows')}
    for t in range(T):
        i=t-w
        if i>=w:
            ph=(h[:,i]>=h[:,i-w:t+1].max(1))&(h[:,i]>h[:,i-1]);pl=(l[:,i]<=l[:,i-w:t+1].min(1))&(l[:,i]<l[:,i-1]);H0=np.where(ph,H1,H0);H1=np.where(ph,h[:,i],H1);th=np.where(ph,i,th)
            for z in range(4,0,-1): Ls[z]=np.where(pl,Ls[z-1],Ls[z])
            Ls[0]=np.where(pl,l[:,i],Ls[0]);tl=np.where(pl,i,tl)
        x=c[:,t];O['higher high'][:,t]=np.where(np.isfinite(H0),np.sign(H1-H0),np.nan);O['higher low'][:,t]=np.where(np.isfinite(Ls[1]),np.sign(Ls[0]-Ls[1]),np.nan);O['over last high'][:,t]=(x-H1)/U;O['over last low'][:,t]=(x-Ls[0])/U;O['low against before'][:,t]=(Ls[0]-Ls[1])/U;O['high against before'][:,t]=(H1-H0)/U;O['since low'][:,t]=np.log1p(t-tl);O['since high'][:,t]=np.log1p(t-th)
        O['touches of low'][:,t]=sum((abs(Ls[z]-Ls[0])<=.1*U)*1. for z in range(1,5));O['low taken back'][:,t]=(l[:,max(0,t-7):t+1].min(1)<Ls[0])&(x>Ls[0]);O['rising lows'][:,t]=sum((Ls[z]>Ls[z+1])*1. for z in range(4))
    return O
def ser7(O,H,L,C,v,m,sd,adr,k):
    c=pd.DataFrame(C).ffill(axis=1).bfill(axis=1).values.astype(float);h=np.where(np.isfinite(H),H,c).astype(float);l=np.where(np.isfinite(L),L,c).astype(float);v=v.astype(float)
    if k>1: n=len(c);h=h.reshape(n,-1,k).max(2);l=l.reshape(n,-1,k).min(2);c=c.reshape(n,-1,k)[:,:,-1];v=v.reshape(n,-1,k).sum(2)
    u=np.where(np.isfinite(adr)&(adr>0),adr,np.nan)*np.nan_to_num(c[:,min(66//k,c.shape[1]-1)],nan=1);R=ind7(h,l,c,v,u)
    if k==1: R['VWAP in bands']=np.where(sd>0,(c-m)/np.maximum(sd,1e-9),0)
    R.update({'swing '+a:b for a,b in swing7(h,l,c,u).items()});return {a:b.astype('f4') for a,b in R.items()}
def daily7(D):   # one row per stock and day, from the days before it
    out=[]
    for s,g in D.groupby('s'):
        if len(g)<60: continue
        h,l,c,v=[g[k].values[None].astype(float) for k in 'hlcv'];r=pd.Series((g.h-g.l)/g.o).rolling(20,min_periods=10).median().bfill().values
        # unit moves with the stock: scale by the running usual range
        R=ind7(h,l,c,v,np.ones(1));u=(r*c[0]);S=swing7(h,l,c,np.ones(1));Z={}
        for k,x in R.items(): Z[k]=x[0] if k in('RSI','Bollinger place','Stochastic','ADX','DI','MFI','OBV slope','volume now') else x[0]/u
        for k,x in S.items(): Z['swing '+k]=x[0]/u if k in('over last high','over last low','low against before','high against before') else x[0]
        e=pd.Series(c[0]).ewm(span=200,adjust=False).mean().values;Z['over EMA200']=(c[0]-e)/u;z=pd.DataFrame(Z,index=g.d.values)
        for k in CH: z[k+' ch3']=z[k]-z[k].shift(3)
        z=z.shift().iloc[40:];z['s']=s;z['d']=z.index;out.append(z)
    R=pd.concat(out).set_index(['s','d']).astype('f4');R.columns=['daily: '+k for k in R.columns];return R[~R.index.duplicated()]
def spy7(Q=(67,69,72,78,90,108)):
    A=pd.read_pickle('../etf/SPY.pkl');A=A[(A.m>=0)&(A.m<390)].sort_values(['d','m']);dd=A.groupby('d').agg(o=('o','first'),h=('h','max'),l=('l','min'),c=('c','last'),v=('v','sum'));r=((dd.h-dd.l)/dd.o).rolling(20,min_periods=5).median().shift().bfill()
    b=A.groupby(['d',A.m//5]).agg(o=('o','first'),h=('h','max'),l=('l','min'),c=('c','last'),v=('v','sum'));h,l,c,v=[b[k].values[None].astype(float) for k in 'hlcv'];u=(r.reindex(b.index.get_level_values(0)).shift(0).values*c[0])
    R=ind7(h,l,c,v,np.ones(1));S=swing7(h,l,c,np.ones(1));Z={}
    for k,x in R.items(): Z['5m '+k]=x[0] if k in('RSI','Bollinger place','Stochastic','ADX','DI','MFI','OBV slope','volume now') else x[0]/u
    for k,x in S.items(): Z['5m swing '+k]=x[0]/u if k in('over last high','over last low','low against before','high against before') else x[0]
    Z=pd.DataFrame(Z,index=b.index);G=dd.reset_index().assign(s='SPY');G['d']=G.d.astype(str);Dy=daily7(G[['s','d','o','h','l','c','v']]).droplevel(0);out=[]
    pc=dd.c.shift()
    for d,z in Z.groupby(level=0):
        k=str(d);iso=f'{k[:4]}-{k[4:6]}-{k[6:]}'
        if k not in Dy.index: continue
        i5=z.index.get_level_values(1).values
        for q in Q:
            w=np.flatnonzero(i5<=q-67)   # candles closed before the moment
            if not len(w): continue
            x=z.iloc[w[-1]].to_dict();cl=b.c.loc[d].iloc[w[-1]];uu=r[d]*cl;x['up from the open']=(cl-dd.o[d])/uu;x['up from yesterday']=(cl-pc[d])/uu;x.update(Dy.loc[k].to_dict());out.append({'d':iso,'q':q,**x})
    R=pd.DataFrame(out).set_index(['d','q']).astype('f4');R.columns=['SPY: '+c for c in R.columns];return R
