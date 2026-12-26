// APC Körpererkennung – kleiner Rechenkern für die Pose-Modelle (WebAssembly SIMD). Eigenentwicklung, ohne fremde Bibliotheken.
#include <wasm_simd128.h>
typedef float f32; typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32;
extern u8 __heap_base; static u32 heap;
#define V v128_t
#define L wasm_v128_load
#define S wasm_v128_store
#define ADD wasm_f32x4_add
#define MUL wasm_f32x4_mul
__attribute__((export_name("alloc"))) void* alloc(u32 n){ if(!heap) heap=(u32)&__heap_base; heap=(heap+63)&~63u; u32 p=heap; heap+=n; u32 need=(heap+65535)>>16, have=__builtin_wasm_memory_size(0); if(need>have && __builtin_wasm_memory_grow(0,need-have)==(unsigned long)-1) return 0; return (void*)p; }
static f32 h2f(u16 h){ u32 s=(u32)(h&0x8000)<<16,e=(h>>10)&31,m=h&1023,r; if(!e){ union{u32 u;f32 f;}v; v.f=(f32)m*5.9604644775390625e-8f; v.u|=s; return v.f; } r=s|((e+112)<<23)|(m<<13); union{u32 u;f32 f;}v; v.u=r; return v.f; }
__attribute__((export_name("expand"))) void expand(const u8*src,f32*dst,int n,int sparse){ if(!sparse){ const u16*h=(const u16*)src; for(int i=0;i<n;i++)dst[i]=h2f(h[i]); return; } const u8*q=src+((n+7)>>3); for(int i=0;i<n;i++){ if(src[i>>3]>>(i&7)&1){ dst[i]=h2f((u16)(q[0]|q[1]<<8)); q+=2; } else dst[i]=0; } }
static inline V actv(V v,int a){ if(a) v=wasm_f32x4_pmax(wasm_f32x4_splat(0),v); if(a==3) v=wasm_f32x4_pmin(wasm_f32x4_splat(6),v); return v; }
static inline f32 acts(f32 v,int a){ if(a&&v<0)v=0; if(a==3&&v>6)v=6; return v; }
static void put8(f32*o,V a,V b,int n){ if(n>=8){ S(o,a); S(o+4,b); return; } f32 t[8]; S(t,a); S(t+4,b); for(int i=0;i<n;i++)o[i]=t[i]; }
static f32 patch[4*7*7*512];
static void conv(const int*p,f32*A,const f32*W){
  const f32*in=A+p[1]; f32*out=A+p[2]; int ih=p[3],iw=p[4],ic=p[5],oh=p[6],ow=p[7],oc=p[8],kh=p[9],kw=p[10],sh=p[11],sw=p[12],pt=p[13],pl=p[14],act=p[15]; const f32*w=W+p[16],*b=W+p[17];
  int n=kh*kw*ic,one=kh==1&&kw==1,tot=oh*ow;
  for(int t=0;t<tot;t+=4){ int m=tot-t<4?tot-t:4; const f32*r[4];
    for(int j=0;j<4;j++){ int q=t+(j<m?j:0),y=q/ow,x=q%ow; if(one){ r[j]=in+(y*sh*iw+x*sw)*ic; continue; }
      f32*d=patch+j*n; r[j]=d; for(int ky=0;ky<kh;ky++)for(int kx=0;kx<kw;kx++){ int yy=y*sh-pt+ky,xx=x*sw-pl+kx; if(yy<0||xx<0||yy>=ih||xx>=iw) for(int c=0;c<ic;c++)*d++=0; else { const f32*s=in+(yy*iw+xx)*ic; for(int c=0;c<ic;c++)*d++=s[c]; } } }
    const f32*ww=w; const f32*r0=r[0],*r1=r[1],*r2=r[2],*r3=r[3];
    for(int o=0;o<oc;o+=8){ V b0=L(b+o),b1=L(b+o+4),a0=b0,a1=b1,c0=b0,c1=b1,d0=b0,d1=b1,e0=b0,e1=b1;
      for(int k=0;k<n;k++){ V w0=L(ww),w1=L(ww+4); ww+=8; V s=wasm_v128_load32_splat(r0+k); a0=ADD(a0,MUL(s,w0)); a1=ADD(a1,MUL(s,w1)); s=wasm_v128_load32_splat(r1+k); c0=ADD(c0,MUL(s,w0)); c1=ADD(c1,MUL(s,w1)); s=wasm_v128_load32_splat(r2+k); d0=ADD(d0,MUL(s,w0)); d1=ADD(d1,MUL(s,w1)); s=wasm_v128_load32_splat(r3+k); e0=ADD(e0,MUL(s,w0)); e1=ADD(e1,MUL(s,w1)); }
      f32*q=out+t*oc+o; int l=oc-o; put8(q,actv(a0,act),actv(a1,act),l); if(m>1)put8(q+oc,actv(c0,act),actv(c1,act),l); if(m>2)put8(q+2*oc,actv(d0,act),actv(d1,act),l); if(m>3)put8(q+3*oc,actv(e0,act),actv(e1,act),l); } } }
static void dw(const int*p,f32*A,const f32*W){
  const f32*in=A+p[1]; f32*out=A+p[2]; int ih=p[3],iw=p[4],ic=p[5],oh=p[6],ow=p[7],kh=p[9],kw=p[10],sh=p[11],sw=p[12],pt=p[13],pl=p[14],act=p[15]; const f32*w=W+p[16],*b=W+p[17];
  for(int y=0;y<oh;y++)for(int x=0;x<ow;x++){ const f32*sp[49],*wp[49]; int n=0; for(int ky=0;ky<kh;ky++){ int yy=y*sh-pt+ky; if(yy<0||yy>=ih)continue; for(int kx=0;kx<kw;kx++){ int xx=x*sw-pl+kx; if(xx<0||xx>=iw)continue; sp[n]=in+(yy*iw+xx)*ic; wp[n++]=w+(ky*kw+kx)*ic; } }
    f32*o=out+(y*ow+x)*ic; int c=0; for(;c+8<=ic;c+=8){ V a=L(b+c),d=L(b+c+4); for(int k=0;k<n;k++){ a=ADD(a,MUL(L(sp[k]+c),L(wp[k]+c))); d=ADD(d,MUL(L(sp[k]+c+4),L(wp[k]+c+4))); } S(o+c,actv(a,act)); S(o+c+4,actv(d,act)); }
    for(;c<ic;c++){ f32 a=b[c]; for(int k=0;k<n;k++)a+=sp[k][c]*wp[k][c]; o[c]=acts(a,act); } } }
__attribute__((export_name("run"))) void run(const int*P,f32*A,const f32*W){
  for(;*P;P+=*P+1){ const int*p=P+1; const f32*in=A+p[1]; f32*out=A+p[2];
    switch(p[0]){
    case 1: conv(p,A,W); break; case 2: dw(p,A,W); break;
    case 3: { const f32*y=A+p[2]; f32*o=A+p[3]; int n=p[4],i=0; for(;i+4<=n;i+=4)S(o+i,actv(ADD(L(in+i),L(y+i)),p[5])); for(;i<n;i++)o[i]=acts(in[i]+y[i],p[5]); break; }
    case 4: { int ih=p[3],iw=p[4],c=p[5],oh=p[6],ow=p[7]; for(int y=0;y<oh;y++)for(int x=0;x<ow;x++){ int yy=y-p[9],xx=x-p[10]; f32*o=out+(y*ow+x)*c; if(yy<0||xx<0||yy>=ih||xx>=iw)for(int k=0;k<c;k++)o[k]=0; else for(int k=0;k<c;k++)o[k]=in[(yy*iw+xx)*c+k]; } break; }
    case 5: { int ih=p[3],iw=p[4],c=p[5],oh=p[6],ow=p[7]; for(int y=0;y<oh;y++){ f32 fy=((f32)y+.5f)*(f32)ih/(f32)oh-.5f; if(fy<0)fy=0; int y0=(int)fy,y1=y0+1<ih?y0+1:ih-1; fy-=(f32)y0; for(int x=0;x<ow;x++){ f32 fx=((f32)x+.5f)*(f32)iw/(f32)ow-.5f; if(fx<0)fx=0; int x0=(int)fx,x1=x0+1<iw?x0+1:iw-1; fx-=(f32)x0; const f32*a=in+(y0*iw+x0)*c,*b=in+(y0*iw+x1)*c,*d=in+(y1*iw+x0)*c,*e=in+(y1*iw+x1)*c; f32*o=out+(y*ow+x)*c; for(int k=0;k<c;k++)o[k]=(a[k]*(1-fx)+b[k]*fx)*(1-fy)+(d[k]*(1-fx)+e[k]*fx)*fy; } } break; }
    case 6: { int iw=p[4],c=p[5],oh=p[6],ow=p[7]; for(int y=0;y<oh;y++)for(int x=0;x<ow;x++){ const f32*a=in+(y*2*iw+x*2)*c; for(int k=0;k<c;k++){ f32 m=a[k]; if(a[c+k]>m)m=a[c+k]; if(a[iw*c+k]>m)m=a[iw*c+k]; if(a[iw*c+c+k]>m)m=a[iw*c+c+k]; out[(y*ow+x)*c+k]=m; } } break; }
    case 7: { int ih=p[3],iw=p[4],s=p[6],c=p[5]/(s*s); for(int y=0;y<ih*s;y++)for(int x=0;x<iw*s;x++)for(int k=0;k<c;k++)out[(y*iw*s+x)*c+k]=in[((y/s)*iw+x/s)*p[5]+((y%s)*s+x%s)*c+k]; break; }
    case 8: { f32*o=out+p[3]; for(int i=0;i<p[4];i++)o[i]=in[i]; break; }
    } } }
