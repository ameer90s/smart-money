/* Parameter search over long-only intraday entry types. Selection uses years 0..2 (2023-2025) only;
   year 3 (2026) is read once to judge what was selected. Money: 1000$ per trade, 2$ fee, 0.5$ slip, 2c spread. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <math.h>
#include <dirent.h>
#include <omp.h>
#define NB 400
#define NY 4
#define NX 25
#define NC (1+3*NX)          /* n, sum, sumsq, hits */
#define NCELL 3888
#define NF 27648
#define MAXV 160
static const int BS[8]={3,3,4,3,3,2,3,2}, OS[8]={4,4,4,4,4,3,3,3};
static const int OM[8][4]={{7,1,5,2},{7,6,4,1},{15,12,8,1},{7,1,2,4},{7,6,4,1},{3,2,1},{7,4,1},{3,2,1}};
static const float TG[5]={5,10,20,40,0}, ST[5]={10,20,40,80,0};
typedef struct{int type;float a,b,c;}Var; static Var V[MAXV]; static int NV=0;
static void add(int t,float a,float b,float c){V[NV].type=t;V[NV].a=a;V[NV].b=b;V[NV].c=c;NV++;}
enum{ORB,PDH,HODPB,EMAX,EMAPB,VWREC,VWPB,DIP,ODROP,GAP,R2G,RSI,BB,FLAG,NHIGH,TIME,CLIMAX,REDREV,REDS};
static void build(void){
  int R[]={5,15,30,60};float bf[]={0,.002f,.005f};for(int i=0;i<4;i++)for(int j=0;j<3;j++)add(ORB,R[i],bf[j],0);
  add(PDH,0,0,0);add(PDH,.003f,0,0);
  float dp[]={.01f,.02f,.03f};for(int i=0;i<3;i++){add(HODPB,dp[i],10,0);add(HODPB,dp[i],30,0);}
  int pr[4][2]={{5,13},{9,21},{8,21},{20,50}};for(int i=0;i<4;i++){add(EMAX,pr[i][0],pr[i][1],1);add(EMAX,pr[i][0],pr[i][1],5);}
  int em[]={9,21,50};for(int i=0;i<3;i++){add(EMAPB,em[i],0,1);add(EMAPB,em[i],0,5);}
  add(VWREC,5,0,0);add(VWREC,15,0,0);add(VWREC,30,0,0);add(VWPB,.001f,0,0);add(VWPB,.003f,0,0);
  float d8[]={.03f,.05f,.07f,.10f,.12f,.15f,.20f};for(int i=0;i<7;i++)for(int k=0;k<3;k++)add(DIP,d8[i],k,0);
  float d9[]={.02f,.04f,.06f,.10f};for(int i=0;i<4;i++){add(ODROP,d9[i],0,0);add(ODROP,d9[i],1,0);}
  float gp[]={-.02f,-.05f,-.10f,.02f,.05f,.10f};int gm[]={1,5,15};for(int i=0;i<6;i++)for(int j=0;j<3;j++)add(GAP,gp[i],gm[j],0);
  add(R2G,0,0,0);add(R2G,.01f,0,0);add(R2G,.03f,0,0);
  add(RSI,2,5,5);add(RSI,2,10,5);add(RSI,14,25,5);add(RSI,14,30,5);add(RSI,14,25,1);add(RSI,14,30,1);
  add(BB,2,0,0);add(BB,2.5f,0,0);add(BB,2,1,0);add(BB,2.5f,1,0);
  add(FLAG,.03f,6,0);add(FLAG,.03f,12,0);add(FLAG,.05f,6,0);add(FLAG,.05f,12,0);
  add(NHIGH,30,3,0);add(NHIGH,30,5,0);add(NHIGH,60,3,0);add(NHIGH,60,5,0);
  int tm[]={1,30,90,210,330};for(int i=0;i<5;i++)add(TIME,tm[i],0,0);
  add(CLIMAX,5,0,0);add(CLIMAX,10,0,0);add(REDREV,5,0,0);add(REDS,3,0,0);add(REDS,5,0,0);
}
typedef struct{int n;int32_t sym;float pdc,pdh,pdl,advsh,atr,sma,chg5;const float*b;}Stock;
typedef struct{float u[NX];uint8_t f[8];int16_t m;int32_t sym;int16_t var;}Trade;
typedef void(*Sink)(void*,const Trade*);
#define M(i) ((int)b[(i)*6])
#define O(i) b[(i)*6+1]
#define H(i) b[(i)*6+2]
#define L(i) b[(i)*6+3]
#define C(i) b[(i)*6+4]
#define Vv(i) b[(i)*6+5]
static void exits(const float*b,int n,int i,float p,int kind,float*u){
  float c=20.f/p+2.5f,sl[5]={0},tp[5]={0},sres[5]={0};int si[5],ti[5],left=0;
  for(int k=0;k<5;k++){si[k]=ti[k]=1<<30;
    if(ST[k]>0){float d=ST[k]-c;if(d<0.5f)d=0.5f;sl[k]=p*(1-d/1000);left++;}
    if(TG[k]>0){tp[k]=p*(1+(TG[k]+c)/1000);left++;}}
  float eod=0;int got=0;
  for(int j=i;j<n&&left>0;j++){
    if(M(j)>=385){eod=(O(j)/p-1)*1000-c;got=1;break;}
    float lo=(j==i&&kind==1)?C(j):L(j),hi=(j==i&&kind==2)?C(j):H(j);
    for(int k=0;k<5;k++){
      if(ST[k]>0&&si[k]==(1<<30)){if(j>i&&O(j)<=sl[k]){si[k]=j;sres[k]=(O(j)/p-1)*1000-c;left--;}else if(lo<=sl[k]){si[k]=j;sres[k]=-ST[k];left--;}}
      if(TG[k]>0&&ti[k]==(1<<30)&&hi>=tp[k]){ti[k]=j;left--;}}
  }
  if(!got){int j=i;while(j<n-1&&M(j)<385)j++;eod=((M(j)>=385?O(j):C(j))/p-1)*1000-c;}
  for(int t=0;t<5;t++)for(int s=0;s<5;s++){int a=ST[s]>0?si[s]:1<<30,z=TG[t]>0?ti[t]:1<<30;
    u[t*5+s]=(a<(1<<30)&&a<=z)?sres[s]:(z<(1<<30)?TG[t]:eod);}
}
static void rsi_(const float*c,int n,int p,float*out){float g=0,l=0;for(int i=0;i<n;i++){out[i]=50;if(!i)continue;float d=c[i]-c[i-1],u=d>0?d:0,v=d<0?-d:0;
    if(i<=p){g+=u/p;l+=v/p;}else{g=(g*(p-1)+u)/p;l=(l*(p-1)+v)/p;}if(i>=p)out[i]=l==0?100:100-100/(1+g/l);}}
static const int EP[7]={5,8,9,13,20,21,50};
static int eidx(int p){for(int i=0;i<7;i++)if(EP[i]==p)return i;return 0;}
static void stockDay(const Stock*s,const uint8_t*spy,const int*need,Sink sink,void*ctx){
  const float*b=s->b;int n=s->n;if(n<30)return;
  float vw[NB],cv[NB],hod[NB],e1[7][NB],c1[NB],r1[NB],av20[NB];int hidx[NB];
  double pv=0,vv=0;float hh=0;int hi_=0;
  for(int i=0;i<n;i++){float tp=(H(i)+L(i)+C(i))/3;pv+=tp*Vv(i);vv+=Vv(i);vw[i]=vv>0?pv/vv:C(i);cv[i]=vv;
    if(H(i)>hh){hh=H(i);hi_=i;}hod[i]=hh;hidx[i]=hi_;c1[i]=C(i);
    double a=0;int k0=i>20?i-20:0;for(int k=k0;k<i;k++)a+=Vv(k);av20[i]=i>k0?a/(i-k0):1e30f;}
  for(int q=0;q<7;q++){float al=2.f/(EP[q]+1);e1[q][0]=c1[0];for(int i=1;i<n;i++)e1[q][i]=e1[q][i-1]+al*(c1[i]-e1[q][i-1]);}
  rsi_(c1,n,14,r1);
  /* 5-minute bars */
  float o5[80],h5[80],l5[80],c5[80],e5[7][80],r52[80],r514[80],mu[80],sd[80];int last5[80],n5=0,buck=-1;
  for(int i=0;i<n;i++){int q=M(i)/5;if(q!=buck){buck=q;o5[n5]=O(i);h5[n5]=H(i);l5[n5]=L(i);c5[n5]=C(i);last5[n5]=i;n5++;}
    else{int k=n5-1;if(H(i)>h5[k])h5[k]=H(i);if(L(i)<l5[k])l5[k]=L(i);c5[k]=C(i);last5[k]=i;}}
  for(int q=0;q<7;q++){float al=2.f/(EP[q]+1);e5[q][0]=c5[0];for(int k=1;k<n5;k++)e5[q][k]=e5[q][k-1]+al*(c5[k]-e5[q][k-1]);}
  rsi_(c5,n5,2,r52);rsi_(c5,n5,14,r514);
  for(int k=0;k<n5;k++){mu[k]=sd[k]=0;if(k<19)continue;double a=0,z=0;for(int t=k-19;t<=k;t++){a+=c5[t];z+=(double)c5[t]*c5[t];}a/=20;mu[k]=a;sd[k]=sqrt(fmax(0,z/20-a*a));}
  float gap=O(0)/s->pdc-1;
  Trade T;T.sym=s->sym;
  /* decision bar j (features), entry bar i */
  #define EMIT(j_,i_,price,kind_) do{int jj=(j_),ii=(i_);if(ii<n&&jj>=0&&M(ii)<=360){float p_=(price);\
      T.var=v;T.m=M(ii);int mm=M(jj);if(mm>389)mm=389;\
      float chg=C(jj)/s->pdc-1,rv=cv[jj]/(s->advsh*(mm+1)/390.f+1);\
      T.f[0]=spy[mm];T.f[1]=rv>=3?2:rv>=1.5f?1:0;T.f[2]=chg<=-.03f?0:chg<.02f?1:chg<.05f?2:3;\
      T.f[3]=M(ii)<60?0:M(ii)<150?1:2;T.f[4]=s->atr>=6?2:s->atr>=3?1:0;T.f[5]=s->pdc>s->sma;\
      T.f[6]=gap<=-.02f?0:gap>=.02f?2:1;T.f[7]=C(jj)>vw[jj];\
      exits(b,n,ii,p_,kind_,T.u);sink(ctx,&T);}goto next;}while(0)
  #define LEVEL(i_,lv) do{float L_=(lv);if(H(i_)>=L_){EMIT((i_)-1,(i_),O(i_)>L_?O(i_):L_,O(i_)>=L_?0:1);}}while(0)
  #define LIMIT(i_,lv) do{float L_=(lv);if(L(i_)<=L_){EMIT((i_)-1,(i_),O(i_)<L_?O(i_):L_,O(i_)<=L_?0:2);}}while(0)
  #define NEXT(i_) do{if((i_)+1<n)EMIT((i_),(i_)+1,O((i_)+1),0);goto next;}while(0)
  for(int v=0;v<NV;v++){
    if(need&&!need[v])continue;const Var*z=&V[v];
    switch(z->type){
    case ORB:{int R=z->a,cnt=0;float h=0;int i=0;for(;i<n&&M(i)<R;i++){if(H(i)>h)h=H(i);cnt++;}if(cnt<R/2+1)break;float lv=h*(1+z->b);for(;i<n&&M(i)<=360;i++)LEVEL(i,lv);break;}
    case PDH:{float lv=s->pdh*(1+z->a);if(O(0)>=lv)break;for(int i=1;i<n;i++)LEVEL(i,lv);break;}
    case HODPB:{float mn=1e30f;int lastk=-1;for(int i=2;i<n;i++){int k=hidx[i-1];float Hh=hod[i-1];if(k!=lastk){lastk=k;mn=1e30f;}else if(L(i-1)<mn)mn=L(i-1);if(H(i)<Hh||M(i)-M(k)<(int)z->b)continue;if(mn<=Hh*(1-z->a))LEVEL(i,Hh);}break;}
    case EMAX:{int f=eidx(z->a),sl=eidx(z->b),P=z->b;if(z->c==1){for(int i=P;i<n;i++)if(e1[f][i-1]<=e1[sl][i-1]&&e1[f][i]>e1[sl][i])NEXT(i);}
              else{for(int k=P;k<n5;k++)if(e5[f][k-1]<=e5[sl][k-1]&&e5[f][k]>e5[sl][k])NEXT(last5[k]);}break;}
    case EMAPB:{int x=eidx(z->a),P=z->a>21?z->a:21;if(z->c==1){for(int i=P;i<n;i++)if(e1[2][i]>e1[5][i]&&L(i)<=e1[x][i]&&C(i)>e1[x][i]&&C(i)>O(i)&&C(i-1)>e1[x][i-1])NEXT(i);}
              else{for(int k=P;k<n5;k++)if(e5[2][k]>e5[5][k]&&l5[k]<=e5[x][k]&&c5[k]>e5[x][k]&&c5[k]>o5[k]&&c5[k-1]>e5[x][k-1])NEXT(last5[k]);}break;}
    case VWREC:{int N=z->a,below=0;for(int i=0;i<n;i++){if(C(i)>vw[i]){if(below>=N)NEXT(i);below=0;}else below++;}break;}
    case VWPB:{int above=0;for(int i=0;i<n;i++){if(above>=10&&L(i)<=vw[i]*(1+z->a)&&C(i)>O(i)&&C(i)>vw[i])NEXT(i);above=C(i)>vw[i]?above+1:0;}break;}
    case DIP:{int k=z->b,dipped=0;float d=z->a;for(int i=1;i<n;i++){
              if(k==0)LIMIT(i,hod[i-1]*(1-d));
              else if(k==1){if(L(i)<=hod[i]*(1-d))dipped=1;if(dipped&&C(i)>O(i))NEXT(i);}
              else{if(dipped)LEVEL(i,H(i-1));if(L(i)<=hod[i-1]*(1-d))dipped=1;}}break;}
    case ODROP:{float lv=O(0)*(1-z->a);int dipped=0;for(int i=1;i<n;i++){if(z->b==0)LIMIT(i,lv);else{if(L(i)<=lv)dipped=1;if(dipped&&C(i)>O(i))NEXT(i);}}break;}
    case GAP:{if(z->a<0?gap>z->a:gap<z->a)break;for(int i=1;i<n;i++)if(M(i)>=(int)z->b){EMIT(i-1,i,O(i),0);}break;}
    case R2G:{if(O(0)>=s->pdc)break;float mn=L(0);for(int i=1;i<n;i++){if(mn<=s->pdc*(1-z->a))LEVEL(i,s->pdc);if(L(i)<mn)mn=L(i);}break;}
    case RSI:{int p=z->a;float th=z->b;if(z->c==5){float*r=p==2?r52:r514;for(int k=p+1;k<n5;k++)if(r[k]<th)NEXT(last5[k]);}else for(int i=15;i<n;i++)if(r1[i]<th)NEXT(i);break;}
    case BB:{float K=z->a;for(int k=20;k<n5;k++){if(z->b==0){if(c5[k]<mu[k]-K*sd[k])NEXT(last5[k]);}else if(c5[k-1]<mu[k-1]-K*sd[k-1]&&c5[k]>mu[k]-K*sd[k])NEXT(last5[k]);}break;}
    case FLAG:{int N=z->b;float run=z->a;for(int i=N+5;i<n;i++){float mx=0,mn=1e30f;for(int t=i-N;t<i;t++){if(H(t)>mx)mx=H(t);if(L(t)<mn)mn=L(t);}
              if(H(i)<mx||(mx-mn)/mn>run*0.4f)continue;float lb=1e30f;int k0=i-N-30;if(k0<0)k0=0;for(int t=k0;t<i-N;t++)if(L(t)<lb)lb=L(t);if(mx>=lb*(1+run))LEVEL(i,mx);}break;}
    case NHIGH:{int N=z->a;for(int i=N;i<n;i++){if(Vv(i)<z->b*av20[i])continue;float mx=0;for(int t=i-N;t<i;t++)if(H(t)>mx)mx=H(t);if(H(i)>mx&&C(i)>O(i))NEXT(i);}break;}
    case TIME:{for(int i=1;i<n;i++)if(M(i)>=(int)z->a){EMIT(i-1,i,O(i),0);}break;}
    case CLIMAX:{for(int i=20;i<n;i++)if(Vv(i)>=z->a*av20[i]&&C(i)>O(i))NEXT(i);break;}
    case REDREV:{for(int i=21;i<n;i++)if(Vv(i-1)>=z->a*av20[i-1]&&C(i-1)<O(i-1))LEVEL(i,H(i-1));break;}
    case REDS:{int N=z->a;for(int i=N+1;i<n;i++){int ok=1;for(int t=i-N;t<i;t++)if(C(t)>=O(t)){ok=0;break;}if(ok)LEVEL(i,H(i-1));}break;}
    }
    next:;
  }
}
/* day files */
static char**files;static int ND;static int*yearOf;
static int cmp(const void*a,const void*b){return strcmp(*(char*const*)a,*(char*const*)b);}
static void*load(const char*f,long*len){FILE*h=fopen(f,"rb");fseek(h,0,SEEK_END);long n=ftell(h);rewind(h);void*p=malloc(n);if(fread(p,1,n,h)!=(size_t)n)exit(1);fclose(h);*len=n;return p;}
static void runDay(const char*f,const int*need,Sink sink,void*ctx){
  long len;char*p=load(f,&len),*q=p+4;int ns=*(int32_t*)q;q+=4;
  uint8_t spy[390];{int n=*(int32_t*)q;q+=4;float pdc=*(float*)q;q+=4;const float*b=(const float*)q;q+=24L*n;
    double pv=0,vv=0;int i=0;uint8_t st=2;for(int m=0;m<390;m++){while(i<n&&M(i)<=m){pv+=(H(i)+L(i)+C(i))/3*Vv(i);vv+=Vv(i);float w=pv/vv;st=(C(i)>w&&C(i)>pdc)?0:(C(i)<w&&C(i)<pdc)?1:2;i++;}spy[m]=st;}}
  for(int k=0;k<ns;k++){Stock s;s.sym=*(int32_t*)q;q+=4;s.n=*(int32_t*)q;q+=4;const float*h=(const float*)q;q+=28;
    s.pdc=h[0];s.pdh=h[1];s.pdl=h[2];s.advsh=h[3];s.atr=h[4];s.sma=h[5];s.chg5=h[6];s.b=(const float*)q;q+=24L*s.n;
    if(s.n<=390)stockDay(&s,spy,need,sink,ctx);}
  free(p);
}
static inline int cellOf(const uint8_t*f){int c=0;for(int d=0;d<8;d++)c=c*BS[d]+f[d];return c;}
typedef struct{float*cube;int y;}P1;
static void sink1(void*ctx,const Trade*t){P1*p=ctx;float*a=p->cube+((size_t)t->var*NCELL+cellOf(t->f))*NY*NC+p->y*NC;
  a[0]+=1;for(int x=0;x<NX;x++){float u=t->u[x];a[1+x]+=u;a[1+NX+x]+=u*u;a[1+2*NX+x]+=u>=4.999f;}}
/* marginalise the base cells into every filter option */
static float*transform(const float*base){
  int ch=NY*NC;size_t pre=1,suf=NCELL;float*cur=malloc((size_t)NCELL*ch*4);memcpy(cur,base,(size_t)NCELL*ch*4);
  for(int d=0;d<8;d++){suf/=BS[d];float*nx=calloc(pre*OS[d]*suf*ch,4);
    for(size_t a=0;a<pre;a++)for(int o=0;o<OS[d];o++)for(int bb=0;bb<BS[d];bb++){if(!(OM[d][o]>>bb&1))continue;
      float*dst=nx+(a*OS[d]+o)*suf*ch;const float*src=cur+(a*BS[d]+bb)*suf*ch;for(size_t k=0;k<suf*ch;k++)dst[k]+=src[k];}
    free(cur);cur=nx;pre*=OS[d];}
  return cur;
}
static void unf(int f,int*o){for(int d=7;d>=0;d--){o[d]=f%OS[d];f/=OS[d];}}
typedef struct{float score;int v,f,x;float n[NY],avg[NY],win[NY];}Cfg;
typedef struct{Cfg*a;int n,cap,min;}Top;
static void top_add(Top*t,const Cfg*c){
  for(int i=0;i<t->n;i++){Cfg*o=&t->a[i];if(o->x==c->x&&o->n[0]==c->n[0]&&o->n[1]==c->n[1]&&o->n[2]==c->n[2]&&fabsf(o->avg[0]-c->avg[0])<1e-4f&&fabsf(o->avg[1]-c->avg[1])<1e-4f)return;}
  if(t->n<t->cap){t->a[t->n++]=*c;}else{t->a[t->min]=*c;}
  if(t->n==t->cap){t->min=0;for(int i=1;i<t->n;i++)if(t->a[i].score<t->a[t->min].score)t->min=i;}
}
static int cscore(const void*a,const void*b){float d=((const Cfg*)b)->score-((const Cfg*)a)->score;return d>0?1:d<0?-1:0;}
typedef struct{Trade*a;size_t n,cap;}Vec;
static void sink2(void*ctx,const Trade*t){Vec*v=ctx;if(v->n==v->cap){v->cap=v->cap?v->cap*2:65536;v->a=realloc(v->a,v->cap*sizeof(Trade));}v->a[v->n++]=*t;}
static int tcmp(const void*a,const void*b){const Trade*x=a,*y=b;if(x->var!=y->var)return x->var-y->var;if(x->m!=y->m)return x->m-y->m;
  uint32_t p=(uint32_t)x->sym*2654435761u,q=(uint32_t)y->sym*2654435761u;return p<q?-1:p>q;}
typedef struct{double m,n26,pos26,sum26;}Agg;
static void agg(Agg*g,int has,double a26){g->m++;if(has){g->n26++;g->pos26+=a26>0;g->sum26+=a26;}}
static void pa(FILE*o,const char*k,Agg g){fprintf(o,"\"%s\":{\"configs\":%.0f,\"with26\":%.0f,\"pos26\":%.4f,\"avg26\":%.4f}",k,g.m,g.n26,g.n26?g.pos26/g.n26:0,g.n26?g.sum26/g.n26:0);}
int main(int argc,char**argv){
  build();const char*dir=argv[1];DIR*d=opendir(dir);struct dirent*e;files=malloc(sizeof(char*)*4000);
  while((e=readdir(d)))if(strstr(e->d_name,".bin")){files[ND]=malloc(512);snprintf(files[ND],512,"%s/%s",dir,e->d_name);ND++;}
  closedir(d);qsort(files,ND,sizeof(char*),cmp);yearOf=malloc(ND*4);int ydays[NY]={0};
  for(int i=0;i<ND;i++){const char*s=strrchr(files[i],'/')+1;int y=atoi(s)-2023;/* Dec 2025 belongs to 2025 */yearOf[i]=y<0?0:y>3?3:y;ydays[yearOf[i]]++;}
  int nt=omp_get_max_threads();if(nt>4)nt=4;size_t cs=(size_t)NV*NCELL*NY*NC;
  fprintf(stderr,"days %d (%d %d %d %d) variants %d threads %d\n",ND,ydays[0],ydays[1],ydays[2],ydays[3],NV,nt);
  float**cube=malloc(sizeof(float*)*nt);for(int t=0;t<nt;t++)cube[t]=calloc(cs,4);
  #pragma omp parallel for num_threads(nt) schedule(dynamic)
  for(int i=0;i<ND;i++){P1 p={cube[omp_get_thread_num()],yearOf[i]};runDay(files[i],NULL,sink1,&p);}
  for(int t=1;t<nt;t++){for(size_t k=0;k<cs;k++)cube[0][k]+=cube[t][k];free(cube[t]);}
  fprintf(stderr,"pass 1 done\n");
  if(getenv("DBG"))for(int v=0;v<NV;v++){float*F=transform(cube[0]+(size_t)v*NCELL*NY*NC);double n=0,a[3]={0};int xs[3]={6,12,24};for(int y=0;y<NY;y++){n+=F[y*NC];for(int q=0;q<3;q++)a[q]+=F[y*NC+1+xs[q]];}
    fprintf(stderr,"DBG v%d type %d %g %g %g n %.0f T5S20 %.2f T10S40 %.2f EODnone %.2f\n",v,V[v].type,V[v].a,V[v].b,V[v].c,n,a[0]/(n+1e-9),a[1]/(n+1e-9),a[2]/(n+1e-9));free(F);}
  int CAP=120,CAP5=60;Top*tv=calloc(NV,sizeof(Top)),*t5=calloc(NV,sizeof(Top));
  Agg base={0},pass={0},strong={0},base5={0},pass5={0},strong5={0};double *vtr=calloc(NV,8);
  #pragma omp parallel for num_threads(nt) schedule(dynamic)
  for(int v=0;v<NV;v++){
    float*F=transform(cube[0]+(size_t)v*NCELL*NY*NC);tv[v].a=malloc(sizeof(Cfg)*CAP);tv[v].cap=CAP;t5[v].a=malloc(sizeof(Cfg)*CAP5);t5[v].cap=CAP5;
    Agg b={0},p={0},s={0},b5={0},p5={0},s5={0};
    for(int f=0;f<NF;f++){const float*a=F+(size_t)f*NY*NC;int ok=1;for(int y=0;y<3;y++)if(a[y*NC]<60)ok=0;if(!ok)continue;
      for(int x=0;x<NX;x++){Cfg c={0};c.v=v;c.f=f;c.x=x;int allpos=1;double mt=1e9,N=0,S=0,Q=0;
        for(int y=0;y<NY;y++){const float*r=a+y*NC;double n=r[0];c.n[y]=n;if(n<1)continue;c.avg[y]=r[1+x]/n;c.win[y]=r[1+2*NX+x]/n;
          if(y<3){double var=r[1+NX+x]/n-(double)c.avg[y]*c.avg[y];double tt=c.avg[y]/sqrt(var>1?var:1)*sqrt(n);if(tt<mt)mt=tt;if(c.avg[y]<=0)allpos=0;N+=n;S+=r[1+x];Q+=r[1+NX+x];}}
        double m=S/N,var=Q/N-m*m,tall=m/sqrt(var>1?var:1)*sqrt(N);int has=c.n[3]>=30;int five=x<5;
        agg(&b,has,c.avg[3]);if(five)agg(&b5,has,c.avg[3]);
        if(allpos){agg(&p,has,c.avg[3]);if(five)agg(&p5,has,c.avg[3]);if(tall>=3){agg(&s,has,c.avg[3]);if(five)agg(&s5,has,c.avg[3]);}
          c.score=(float)(tall+mt);
          if(tv[v].n<CAP||c.score>tv[v].a[tv[v].min].score)top_add(&tv[v],&c);
          if(five&&(t5[v].n<CAP5||c.score>t5[v].a[t5[v].min].score))top_add(&t5[v],&c);}
      }}
    free(F);
    #pragma omp critical
    {
      #define ACC(G,g) G.m+=g.m;G.n26+=g.n26;G.pos26+=g.pos26;G.sum26+=g.sum26;
      ACC(base,b)ACC(pass,p)ACC(strong,s)ACC(base5,b5)ACC(pass5,p5)ACC(strong5,s5)}
  }
  free(cube[0]);
  /* shortlist: ranked on 2023-2025 only */
  int na=0,n5_=0;Cfg*A=malloc(sizeof(Cfg)*(size_t)NV*CAP),*B5=malloc(sizeof(Cfg)*(size_t)NV*CAP5);
  for(int v=0;v<NV;v++){memcpy(A+na,tv[v].a,sizeof(Cfg)*tv[v].n);na+=tv[v].n;memcpy(B5+n5_,t5[v].a,sizeof(Cfg)*t5[v].n);n5_+=t5[v].n;}
  qsort(A,na,sizeof(Cfg),cscore);qsort(B5,n5_,sizeof(Cfg),cscore);if(na>4000)na=4000;if(n5_>2000)n5_=2000;
  int K=na+n5_;Cfg*S=malloc(sizeof(Cfg)*(K+1));memcpy(S,A,sizeof(Cfg)*na);memcpy(S+na,B5,sizeof(Cfg)*n5_);
  fprintf(stderr,"shortlist %d + %d\n",na,n5_);
  int*need=calloc(NV,4);for(int k=0;k<K;k++)need[S[k].v]=1;
  float*R=malloc((size_t)K*ND*4+4);
  #pragma omp parallel num_threads(nt)
  { Vec vec={0};
    #pragma omp for schedule(dynamic)
    for(int i=0;i<ND;i++){vec.n=0;runDay(files[i],need,sink2,&vec);if(vec.n)qsort(vec.a,vec.n,sizeof(Trade),tcmp);
      size_t*lo=calloc(NV+1,sizeof(size_t));for(size_t q=0;q<vec.n;q++)lo[vec.a[q].var+1]++;for(int v=0;v<NV;v++)lo[v+1]+=lo[v];
      for(int k=0;k<K;k++){int o[8];unf(S[k].f,o);float r=NAN;for(size_t q=lo[S[k].v];q<lo[S[k].v+1];q++){const Trade*t=&vec.a[q];int ok=1;for(int dd=0;dd<8;dd++)if(!(OM[dd][o[dd]]>>t->f[dd]&1)){ok=0;break;}if(ok){r=t->u[S[k].x];break;}}R[(size_t)k*ND+i]=r;}
      free(lo);} free(vec.a); }
  FILE*o=fopen(argv[2],"w");fprintf(o,"{\"days\":[%d,%d,%d,%d],\"variants\":%d,",ydays[0],ydays[1],ydays[2],ydays[3],NV);
  pa(o,"base",base);fputc(',',o);pa(o,"pass",pass);fputc(',',o);pa(o,"strong",strong);fputc(',',o);pa(o,"base5",base5);fputc(',',o);pa(o,"pass5",pass5);fputc(',',o);pa(o,"strong5",strong5);
  fprintf(o,",\"list\":[");
  for(int k=0;k<K;k++){Cfg*c=&S[k];Var*z=&V[c->v];int op[8];unf(c->f,op);
    fprintf(o,"%s{\"g\":\"%s\",\"v\":[%d,%g,%g,%g],\"f\":[%d,%d,%d,%d,%d,%d,%d,%d],\"T\":%g,\"S\":%g,\"score\":%.3f,\"all\":[",k?",":"",k<na?"any":"five",z->type,z->a,z->b,z->c,op[0],op[1],op[2],op[3],op[4],op[5],op[6],op[7],TG[c->x/5],ST[c->x%5],c->score);
    for(int y=0;y<NY;y++)fprintf(o,"%s[%.0f,%.3f,%.4f]",y?",":"",c->n[y],c->avg[y],c->win[y]);
    fprintf(o,"],\"one\":[");
    for(int y=0;y<NY;y++){int n=0,w=0;double s=0,a=1000,lowest=1000;for(int i=0;i<ND;i++){if(yearOf[i]!=y)continue;float u=R[(size_t)k*ND+i];if(isnan(u))continue;n++;w+=u>0;s+=u;if(a>50)a=a*(1+(u+2)/1000)-2;if(a<lowest)lowest=a;}
      fprintf(o,"%s[%d,%.4f,%.3f,%.0f,%.0f]",y?",":"",n,n?(double)w/n:0,n?s/n:0,a,lowest);}
    fprintf(o,"]}");}
  fprintf(o,"]}\n");fclose(o);return 0;
}
