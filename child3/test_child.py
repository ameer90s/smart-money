# each promise, tested on made-up cases
import numpy as np,json,hashlib
from brain import *
NM=[f'i{k}' for k in range(6)];c=Child(6,2,NM,['a','b'],1);r=np.random.default_rng(0);c.A[0].mu=0
z=c.add(4,9,-1,1);g=c.add(3,8,-1,1);assert (c.state[[z,g]]==1).all()
Z=np.zeros((20,c.NC),'f4');Z[:5,z]=1;Z[5:10,g]=1;y=np.r_[np.full(5,-10.),np.full(5,10.),np.zeros(10)]
c.night_notes(Z,y+r.normal(0,1,20));assert c.state[z]==1,'one day must not make a rule'
for k in range(18): c.ndays+=1;c.night_notes(Z,y+r.normal(0,1,20))
assert c.state[z]==1,'95 cases are not 100';c.night_notes(Z,y);assert c.state[z]==2 and c.state[g]==0,'100 cases: the right note becomes a rule, the wrong one falls';print('3 a note is a rule only after 100 later cases on 20 days: ok')
Q=np.full((1,6),0,'u1');Q[0,0]=31;Q[0,1]=31;X=c.inp(Q,np.zeros((1,2)),np.zeros((1,3)));assert X[0,8+z]>0;c.state[z]=1;assert c.inp(Q,np.zeros((1,2)),np.zeros((1,3)))[0,8+z]==0;c.state[z]=2;print('  only proven rules reach the brain: ok')
n=0
while c.state[z]==2 and n<300: n+=1;c.ndays+=1;c.night_notes(Z,-y)
assert n>3 and c.state[z]==0,n;print('  one bad day changes nothing; the rule fell after',n,'days of failing: ok')
c=Child(6,2,NM,['a','b'],1);c.stop={'free':False};mk=lambda p,w:dict(track='free',chance=p,say=p,got=10. if w else -10.,promise=1.,ex=8)
c.picks=[mk(.6,k%10<6) for k in range(100)];c.after([],None,None,None,None,None);assert not c.stop['free'];c.picks=[mk(.6,k%10<4) for k in range(100)];c.after([],None,None,None,None,None);assert c.stop['free'];c.picks=[mk(.6,k%10<6) for k in range(100)];c.after([],None,None,None,None,None);assert not c.stop['free'];print('4 says 60 and wins 60: trades; says 60 and wins 40: stops itself; right again: returns: ok')
c.cal['free']=[(.6,k%10<4) for k in range(400)];assert abs(c.word('free',.6)-.4)<.02;print('  its word comes down to what really happened: ok')
Q=r.integers(0,32,(50,6)).astype('u1');S=np.zeros((50,2),'u1');X=c.inp(Q,S,np.zeros((50,3)));P,B=c.think(X);P[:]=r.normal(0,5,P.shape);h=c.hash;new=c.decide('d',np.arange(50),P,B,X,np.arange(50),np.arange(50),[(str(k),) for k in range(50)]);assert new and all('got' not in q and q['why'] for q in new);hh=h
for q in new: hh=hashlib.sha256((hh+json.dumps({k:v for k,v in q.items() if k not in('ix','hash')},sort_keys=True)).encode()).hexdigest()[:16];assert hh==q['hash']
print('6 decision, chance and reasons are written and sealed before the outcome: ok')
