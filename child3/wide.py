# every indicator and every known set-up, for many stock-days at once. The value at candle t uses candles 0..t only.
import numpy as np,pandas as pd
from ti7 import ind7,swing7,ew,roll
mx=lambda X,n:roll(X,n,np.max); mn=lambda X,n:roll(X,n,np.min); av=lambda X,n:roll(X,n,np.mean); sm=lambda X,n:roll(X,n,np.sum)
def lag(X,k): return np.c_[np.repeat(X[:,:1],k,1),X[:,:-k]] if k<X.shape[1] else np.repeat(X[:,:1],X.shape[1],1)
def resample(o,h,l,c,v,k):
    n=len(c);f=lambda X:X.reshape(n,-1,k);return f(o)[:,:,0],f(h).max(2),f(l).min(2),f(c)[:,:,-1],f(v).sum(2)
def supert(h,l,c,a,m=3.):
    n,T=c.shape;md=(h+l)/2;ub=md[:,0]+m*a[:,0];lb=md[:,0]-m*a[:,0];d=np.ones(n);S=np.zeros((n,T));G=np.zeros((n,T))
    for t in range(1,T):
        U=md[:,t]+m*a[:,t];L=md[:,t]-m*a[:,t];u1=np.where(c[:,t-1]<=ub,np.minimum(U,ub),U);l1=np.where(c[:,t-1]>=lb,np.maximum(L,lb),L);d=np.where(c[:,t]>ub,1,np.where(c[:,t]<lb,-1,d));ub,lb=u1,l1;S[:,t]=d;G[:,t]=c[:,t]-np.where(d>0,lb,ub)
    return S,G
def psar(h,l):
    n,T=h.shape;s=l[:,0].copy();e=h[:,0].copy();af=np.full(n,.02);d=np.ones(n);D=np.ones((n,T));G=np.zeros((n,T))
    for t in range(1,T):
        s=s+af*(e-s);fl=np.where(d>0,l[:,t]<s,h[:,t]>s);ne=np.where(d>0,np.maximum(e,h[:,t]),np.minimum(e,l[:,t]));af=np.where(fl,.02,np.where(ne!=e,np.minimum(.2,af+.02),af));s=np.where(fl,e,s);e=np.where(fl,np.where(d>0,l[:,t],h[:,t]),ne);d=np.where(fl,-d,d);D[:,t]=d;G[:,t]=s
    return D,G
def wide(o,h,l,c,v,U1):
    U=U1[:,None];P=lag(c,1);d=c-P;up,dw=np.maximum(d,0),np.maximum(-d,0);tr=np.maximum(h-l,np.maximum(abs(h-P),abs(l-P)));A=np.maximum(ew(tr,1/14),1e-6*c);tp=(h+l+c)/3;rg=np.maximum(h-l,1e-7*c);R=dict(ind7(h,l,c,v,U1));R.update({'swing '+a:b for a,b in swing7(h,l,c,U1).items()});vs=sm(v,20);V=vs/20+1
    for k in(1,3,6,12,24): R[f'return {k}']=(c-lag(c,k))/U
    for k in(2,7,21): a,b=ew(up,1/k),ew(dw,1/k);R[f'RSI {k}']=100*a/np.maximum(a+b,1e-12)
    rs=R['RSI'];a,b=mx(rs,14),mn(rs,14);R['Stoch RSI']=(rs-b)/np.maximum(a-b,1e-9);a,b=sm(up,14),sm(dw,14);R['CMO']=(a-b)/np.maximum(a+b,1e-12)
    for k in(5,50): a,b=mx(h,k),mn(l,k);R[f'Stochastic {k}']=(c-b)/np.maximum(a-b,1e-9)
    m=av(tp,20);R['CCI']=(tp-m)/np.maximum(.015*av(abs(tp-m),20),1e-9);M=ew(c,2/13)-ew(c,2/27);sg=ew(M,.2);R['MACD turned up']=((M>sg)&(lag(M,3)<lag(sg,3)))*1.;e=ew(ew(ew(c,.125),.125),.125);R['TRIX']=1e4*(e/lag(e,1)-1);R['TSI']=100*ew(ew(d,2/26),2/14)/np.maximum(ew(ew(abs(d),2/26),2/14),1e-12)
    bp=c-np.minimum(l,P);f=lambda k:sm(bp,k)/np.maximum(sm(tr,k),1e-9);R['Ultimate oscillator']=(4*f(7)+2*f(14)+f(28))/7;md=(h+l)/2;R['Awesome oscillator']=(av(md,5)-av(md,34))/U
    T=c.shape[1];ix=np.arange(T)[None]
    for nm,X,g in(('Aroon up',h,np.argmax),('Aroon down',-l,np.argmax)): R[nm]=np.stack([g(X[:,max(0,t-24):t+1],1)/max(min(24,t),1) for t in range(T)],1)
    R['Vortex']=(sm(abs(h-lag(l,1)),14)-sm(abs(l-lag(h,1)),14))/np.maximum(sm(tr,14),1e-9);S,G=supert(h,l,c,A);R['Supertrend side']=S;R['Supertrend distance']=G/U;S2,G2=psar(h,l);R['Parabolic side']=S2;R['Parabolic distance']=(c-G2)/U
    t9,k26=(mx(h,9)+mn(l,9))/2,(mx(h,26)+mn(l,26))/2;R['Ichimoku tenkan over kijun']=(t9-k26)/U;R['Ichimoku over kijun']=(c-k26)/U;s1,s2=lag((t9+k26)/2,26),lag((mx(h,52)+mn(l,52))/2,26);R['Ichimoku over cloud']=(c-np.maximum(s1,s2))/U;R['Ichimoku cloud']=(s1-s2)/U
    e9,e20,e50=ew(c,.2),ew(c,2/21),ew(c,2/51);R['EMA 9/20/50 order']=(e9>e20)*1.+(e20>e50);hm=2*ew(c,2/9)-ew(c,2/17);R['Hull slope']=(hm-lag(hm,2))/U
    k=20;w=np.arange(k)-(k-1)/2;ww=(w*w).sum();pc=np.c_[np.repeat(c[:,:1],k-1,1),c];win=np.lib.stride_tricks.sliding_window_view(pc,k,1);b=win@w/ww;mm=win.mean(2);vr=win.var(2)*k;R['regression slope']=b*k/U;R['regression fit']=b*b*ww/np.maximum(vr,1e-15);R['regression gap']=(c-mm-b*(k-1)/2)/U
    s5=roll(c,50,np.std);R['Bollinger place 50']=(c-av(c,50))/np.maximum(2*s5,1e-7*c);bw=R['Bollinger width'];R['Bollinger squeeze']=bw/np.maximum(av(bw,40),1e-9);R['Keltner place']=(c-e20)/(2*A);R['ATR %']=100*A/c;R['ATR against before']=np.log(av(tr,5)/np.maximum(av(tr,40),1e-9)+1e-6);R['Choppiness']=np.log10(sm(tr,14)/np.maximum(mx(h,14)-mn(l,14),1e-9)+1e-9)
    for k in(10,30): R[f'efficiency {k}']=abs(c-lag(c,k))/np.maximum(sm(abs(d),k),1e-9)
    r=d/P;r1=av(r,30);r2=np.sqrt(np.maximum(av(r*r,30)-r1*r1,1e-14));R['skew']=(av(r**3,30)-3*r1*av(r*r,30)+2*r1**3)/r2**3;R['fat tails']=av((r-r1)**4,30)/r2**4;R['memory of returns']=av(r*lag(r,1),30)/r2**2
    R['volume last']=np.log((v+1)/V);R['up volume share']=sm(v*(d>0),20)/np.maximum(vs,1);mf=((c-l)-(h-c))/rg;R['Chaikin money flow']=sm(mf*v,20)/np.maximum(vs,1);ad=np.cumsum(mf*v,1);R['Chaikin oscillator']=(ew(ad,.5)-ew(ad,2/11))/V;R['Force index']=ew(d*v,2/14)/(U*V);R['price-volume trend']=sm(r*v,20)/np.maximum(vs,1)*c/U;R['over rolling VWAP']=(c-sm(tp*v,20)/np.maximum(vs,1e-9)*(vs>0)-c*(vs<=0))/U;R['effort no result']=np.log((v+1)/V)-np.log(rg/A+.01)
    bd=c-o;hi,lo=np.maximum(c,o),np.minimum(c,o);R['body']=bd/rg;R['upper wick']=(h-hi)/rg;R['lower wick']=(lo-l)/rg;R['candle size']=rg/A;bp1,o1,c1=lag(bd,1),lag(o,1),lag(c,1);R['engulfing']=((bd>0)&(bp1<0)&(c>=o1)&(o<=c1))*1.-((bd<0)&(bp1>0)&(c<=o1)&(o>=c1));R['hammer']=((lo-l>2*abs(bd))&(h-hi<abs(bd)+.1*rg))*1.;R['shooting star']=((h-hi>2*abs(bd))&(lo-l<abs(bd)+.1*rg))*1.;R['doji']=(abs(bd)<.1*rg)*1.;R['inside candle']=((h<=lag(h,1))&(l>=lag(l,1)))*1.;R['outside candle']=((h>lag(h,1))&(l<lag(l,1)))*1.;R['morning star']=((lag(bd,2)<0)&(abs(bp1)<.3*lag(rg,1))&(bd>0)&(c>(lag(o,2)+lag(c,2))/2))*1.;R['three green']=((bd>0)&(bp1>0)&(lag(bd,2)>0))*1.;R['three red']=((bd<0)&(bp1<0)&(lag(bd,2)<0))*1.;R['lower wicks 10']=av((lo-l)/rg,10);R['upper wicks 10']=av((h-hi)/rg,10);R['red candles 10']=av((bd<0)*1.,10);R['Heikin-Ashi']=((o+h+l+c)/4-ew((o+c)/2,.5))/U
    H,L=mx(h,60),mn(l,60);R['Fibonacci place']=fb=(c-L)/np.maximum(H-L,1e-9);R['nearest Fibonacci line']=np.minimum.reduce([abs(1-fb-q) for q in(.236,.382,.5,.618,.786)]);R['z-score 50']=(c-av(c,50))/np.maximum(s5,1e-7*c)
    return {a:np.asarray(b,'f4') for a,b in R.items()}
def setups(o,h,l,c,v,W,vw,sd,pcl,phi,plo):   # five-minute candles; 66 = 9:30. Each is true at the candle that completes the set-up
    T=c.shape[1];Z=np.zeros(c.shape,bool);ix=np.arange(T)[None];rt=ix>=66;c1,o1,l1,h1=lag(c,1),lag(o,1),lag(l,1),lag(h,1);S={};op=o[:,66:67];e9,e20,e50=ew(c,.2),ew(c,2/21),ew(c,2/51);dh=np.maximum.accumulate(np.where(rt,h,-1),1);dl=np.minimum.accumulate(np.where(rt,l,9e9),1);dh1,dl1=lag(dh,1),lag(dl,1);pmh=h[:,:66].max(1,keepdims=True);pml=l[:,:66].min(1,keepdims=True);V=sm(v,20)/20+1;up=c>o;rsi=W['RSI'];bbp=W['Bollinger place'];sq=W['Bollinger squeeze']
    for k,n in((1,'ORB5'),(3,'ORB15'),(6,'ORB30'),(12,'ORB60')): H=h[:,66:66+k].max(1,keepdims=True);S[n]=(ix>=66+k)&(c>H)&(c1<=H)
    S['VWAP reclaim']=(c>vw)&(c1<=lag(vw,1))&(sm((c<vw)*1.,7)>=5);S['VWAP bounce']=(l<=vw*1.001)&(c>vw)&up&(sm((c>vw)*1.,12)>=10);S['VWAP lower band back in']=(c>vw-2*sd)&(c1<=lag(vw-2*sd,1));S['EMA 9 over 20']=(e9>e20)&(lag(e9,1)<=lag(e20,1));S['EMA 20 over 50']=(e20>e50)&(lag(e20,1)<=lag(e50,1));S['pullback to EMA 20']=(e20>lag(e20,3))&(l<=e20)&(c>e20)&up&(sm((c>e20)*1.,10)>=8);S['pullback to EMA 9']=(e9>lag(e9,3))&(l<=e9)&(c>e9)&up&(sm((c>e9)*1.,8)>=7)
    S['new high of the day']=(ix>=72)&(c>dh1);S['premarket high break']=(c>pmh)&(c1<=pmh);S['premarket low back over']=(c>pml)&(c1<=pml);S['yesterday high break']=(c>phi)&(c1<=phi);S['yesterday low back over']=(c>plo)&(c1<=plo);S['red to green']=(c>pcl)&(c1<=pcl);S['back over the open']=(c>op)&(c1<=op)&(ix>67)
    S['RSI oversold turns']=(lag(rsi,1)<30)&(rsi>=30);S['RSI 2 extreme']=(lag(W['RSI 2'],1)<5)&up;S['lower Bollinger back in']=(bbp>-1)&(lag(bbp,1)<=-1);S['upper Bollinger ride']=(bbp>1)&(lag(bbp,1)<=1);S['squeeze break']=(lag(sq,1)<.6)&(c>mx(h1,12));S['MACD turn under zero']=(W['MACD hist']>0)&(lag(W['MACD hist'],1)<=0)&(W['MACD']<0);S['MACD turn over zero']=(W['MACD hist']>0)&(lag(W['MACD hist'],1)<=0)&(W['MACD']>=0);S['Supertrend flip']=(W['Supertrend side']>0)&(lag(W['Supertrend side'],1)<0);S['Parabolic flip']=(W['Parabolic side']>0)&(lag(W['Parabolic side'],1)<0);S['Donchian 20 break']=c>mx(h1,20);S['cloud break']=(W['Ichimoku over cloud']>0)&(lag(W['Ichimoku over cloud'],1)<=0);S['Stochastic cross up low']=(W['Stochastic']>.2)&(lag(W['Stochastic'],1)<=.2)
    S['engulfing at the low']=(W['engulfing']>0)&(mn(l,4)<=dl+1e-7);S['hammer at the low']=(W['hammer']>0)&(l<=dl+1e-7);S['morning star']=W['morning star']>0;S['inside break']=(lag(W['inside candle'],1)>0)&(c>lag(h,2));mv=(lag(c,4)-lag(c,10));S['bull flag']=(mv>1.5*W['ATR %']/100*c*1.5)&(mx(lag(h,1),3)-mn(lag(l,1),3)<.5*mv)&(c>mx(h1,3));S['double bottom']=(abs(mn(l,4)-lag(mn(l,12),6))<.0025*c)&(c>h1)&(c<dh*.985);S['lower low taken back']=(mn(l,3)<lag(mn(l,20),3))&(c>lag(mn(l,20),3));S['three green']=(W['three green']>0)&(lag(W['three green'],1)<=0)
    for q in(3,5,7,10,12): S[f'fall {q}%']=(l<=dh1*(1-q/100))&(ix>67)
    S['volume climax low']=(v>3*V)&(l<=dl)&(c-l>.5*(h-l));S['opening drive']=(ix==66)&(c>o)&(c-l>.7*(h-l))&(v>2*V);S['gap up holds']=(ix==69)&(op>pcl*1.02)&(c>op);S['gap down turns']=(ix==69)&(op<pcl*.98)&(c>op);S['first candle']=ix==66;S['10:00']=ix==71;S['11:00']=ix==83;S['12:30']=ix==101;S['14:00']=ix==119;S['15:00']=ix==131
    return {k:np.broadcast_to(x,c.shape) for k,x in S.items()}
