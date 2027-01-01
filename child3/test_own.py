# the brain at one moment must equal the brain over the whole day; his learning must be the true slope; and nothing after the minute may matter
import numpy as np,own,sys
D=own.Day(sys.argv[1]);F=D.Q.shape[2];b=own.Brother(3,F,int(sys.argv[2]),np.zeros(F,int));b.gate[:]=1
for k,v in b.P.items(): b.P[k]=(v+np.random.default_rng(1).normal(0,.02,v.shape)).astype('f4')
H=b.allm(D);r=np.random.default_rng(0);i=r.integers(0,D.n,300);m=r.integers(0,D.M,300);o,_=b.forward(b.gather(D,i,m));print('one moment = whole day:',np.abs(o*25-H[i,m]).max());assert np.abs(o*25-H[i,m]).max()<.05*max(1,np.abs(H).max()/25)
for k in b.P: b.P[k]=b.P[k].astype('f8')
B=b.gather(D,i[:64],m[:64]);T=r.normal(0,1,64);L=lambda:.5*((b.forward(B)[0]-T)**2).sum();c=b.forward(B,True);g=b.back(c,c[0]-T)
for k in b.P:
    ix=np.unravel_index(np.abs(g[k]).argmax(),g[k].shape);x=b.P[k][ix];e=1e-4;b.P[k][ix]=x+e;u=L();b.P[k][ix]=x-e;v=L();b.P[k][ix]=x;n=(u-v)/2/e;assert abs(n-g[k][ix])<.03*abs(n)+1e-3,(k,n,g[k][ix])
print('slopes true');m0=200;R1=D.R1.copy();D.R1=R1.copy();D.R1[:,own.M0+m0:]=9;D.R5=D.R5.copy();D.R5[:,(own.M0+m0)//5:]=9;D.RS=D.RS.copy();D.RS[own.M0+m0:]=9
for k in b.P: b.P[k]=b.P[k].astype('f4')
H2=b.allm(D);print('future hidden, change before the minute:',np.abs(H2[:,:m0+1]-H[:,:m0+1]).max(),'after:',np.abs(H2[:,m0+5:]-H[:,m0+5:]).max());assert np.abs(H2[:,:m0+1]-H[:,:m0+1]).max()<1e-3
