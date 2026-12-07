/*
 * modern-scenes.js — "A History of Conflict: Living History" · Module 3 (Modern Era & Finale)
 *
 * Plain WebGL1, zero libraries, zero network. Safe to inline in a <script> tag.
 *
 *   window.HOC_LIVING_MODERN.create(gl, assets, shared) -> {
 *       render(slideIndex, t, enterT, state),   // slideIndex 6..10
 *       hitTest(slideIndex, normX, normY),      // slide 10 only -> 1..9 | -1
 *       dispose()
 *   }
 *
 *   shared.textures[0..8]  WebGLTexture, UNPACK_FLIP_Y_WEBGL=false  (v=0 is the TOP of the image)
 *   state = { width, height, dpr, mouseX, mouseY (-1..1), orbitX, orbitY (radians),
 *             alpha (0..1 fade), hoveredArtifact (-1 | 1..9), safeLeft (default 0.44) }
 *
 * Slides
 *   6  1917 Balfour   — billowing cotton-rag letter unrolls; pixel-measured ink-highlight ribbons
 *   7  1924 Caliphate — silver-gelatin glass plate; 48-shard 12-point Ottoman medallion fractures
 *   8  1948           — curved projection plate, magnesium flash, drifting embers/arch/key lights
 *   9  1965 Vatican II— curved vaulted apse projection, 7 god-rays, 220 motes, 3 golden rings unite
 *  10  After 1965     — 3D astrolabe constellation of all 9 artifacts over a rippling water mirror
 *
 * Every render() sets the GL state it needs and restores defaults afterwards
 * (blend/depth/cull off, colorMask all, depthMask on, buffers unbound, attribs 0..7 disabled).
 * Output alpha channel is preserved at 1 (colorMask alpha=false after the clear).
 */
(function () {
  'use strict';

  /* ================================================================ math */
  var TAU = Math.PI * 2;
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function sat(x) { return clamp(x, 0, 1); }
  function ease(x) { x = sat(x); return x * x * (3 - 2 * x); }
  function easeOut(x) { x = sat(x); return 1 - Math.pow(1 - x, 3); }
  function easeInOut(x) { x = sat(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function mix(a, b, t) { return a + (b - a) * t; }
  function v3sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function v3add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function v3mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function v3dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function v3cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function v3norm(a) { var l = Math.sqrt(v3dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function m4() { var m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; }
  function mmul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function mchain() { var m = arguments[0]; for (var i = 1; i < arguments.length; i++) m = mmul(m, arguments[i]); return m; }
  // perspective with lens shift: the view axis lands on NDC (sx, sy)
  function persp(fovy, asp, n, f, sx, sy) {
    var t = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[8] = -sx; m[9] = -sy;
    m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
    return m;
  }
  function lookAt(e, c, u) {
    var z = v3norm(v3sub(e, c)), x = v3norm(v3cross(u, z)), y = v3cross(z, x), m = m4();
    m[0] = x[0]; m[4] = x[1]; m[8] = x[2];
    m[1] = y[0]; m[5] = y[1]; m[9] = y[2];
    m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
    m[12] = -v3dot(x, e); m[13] = -v3dot(y, e); m[14] = -v3dot(z, e);
    return m;
  }
  function mtrans(x, y, z) { var m = m4(); m[12] = x; m[13] = y; m[14] = z; return m; }
  function mscale(x, y, z) { var m = m4(); m[0] = x; m[5] = y === undefined ? x : y; m[10] = z === undefined ? x : z; return m; }
  function mrotX(a) { var c = Math.cos(a), s = Math.sin(a), m = m4(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
  function mrotY(a) { var c = Math.cos(a), s = Math.sin(a), m = m4(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }
  function mrotZ(a) { var c = Math.cos(a), s = Math.sin(a), m = m4(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }
  function mrotAxis(ax, a) {
    ax = v3norm(ax); var c = Math.cos(a), s = Math.sin(a), t = 1 - c, x = ax[0], y = ax[1], z = ax[2], m = m4();
    m[0] = t * x * x + c; m[1] = t * x * y + s * z; m[2] = t * x * z - s * y;
    m[4] = t * x * y - s * z; m[5] = t * y * y + c; m[6] = t * y * z + s * x;
    m[8] = t * x * z + s * y; m[9] = t * y * z - s * x; m[10] = t * z * z + c;
    return m;
  }
  function mbasis(R, U, F, p) {
    var m = m4();
    m[0] = R[0]; m[1] = R[1]; m[2] = R[2];
    m[4] = U[0]; m[5] = U[1]; m[6] = U[2];
    m[8] = F[0]; m[9] = F[1]; m[10] = F[2];
    m[12] = p[0]; m[13] = p[1]; m[14] = p[2];
    return m;
  }
  function minvert(m) {
    var a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7],
      a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10,
      b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12,
      b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30,
      b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    var o = new Float32Array(16);
    if (!det) return m4();
    det = 1 / det;
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return o;
  }
  function xform(m, p) {
    var x = p[0], y = p[1], z = p[2];
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  }
  // reflection about the horizontal plane y = h
  function mmirrorY(h) { var m = m4(); m[5] = -1; m[13] = 2 * h; return m; }

  /* ============================================== Balfour measurements
   * Measured on 07-balfour-declaration.webp (730x960) from an ink-row/column profile
   * (ink = luma < 110), then padded ~5px. u: 0 left -> 1 right, v: 0 top -> 1 bottom.
   *   A "a national home for the"                     px x 436-710, y 383-399
   *   B "Jewish people"                               px x  68-226, y 422-441 (comma excluded)
   *   C "civil and religious rights of"               px x 289-638, y 534-555
   *   D "existing non-Jewish communities in Palestine" px x  70-604, y 573-593 (comma excluded)
   * rect = [u0, v0, u1, v1]
   */
  var BALFOUR_HL = [
    [0.5904, 0.3948, 0.9781, 0.4208],   // phrase 1, line 1
    [0.0863, 0.4354, 0.3123, 0.4646],   // phrase 1, line 2
    [0.3904, 0.5521, 0.8781, 0.5823],   // phrase 2, line 1
    [0.0890, 0.5927, 0.8329, 0.6229]    // phrase 2, line 2
  ];

  /* ============================================================ shaders */
  var PREC = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  var NOISE = [
    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
    ' float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));',
    ' return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}',
    'float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.03+vec2(17.1,9.2);a*=.5;}return s;}',
    'float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}'
  ].join('\n');

  /* ---- full-screen: backgrounds (7..11), god-rays (20), post multiply (30) ---- */
  var VS_FULL = 'attribute vec2 aP;varying vec2 vUV;void main(){vUV=aP*.5+.5;gl_Position=vec4(aP,0.,1.);}';
  var FS_BG = PREC + NOISE + [
    'varying vec2 vUV;',
    'uniform vec2 uRes,uHero;uniform float uTime,uEnter,uMode,uSafe,uFlash,uAlpha,uK,uWaterY;',
    'uniform mat4 uInvVP;uniform vec3 uMoon,uGold;',
    'vec3 sky11(vec3 rd){',
    ' float h=clamp(rd.y,-.2,1.);',
    ' vec3 c=mix(vec3(.030,.036,.066),vec3(.006,.008,.022),smoothstep(0.,.55,h));',
    ' float m=max(dot(rd,uMoon),0.);',
    ' c+=vec3(.85,.88,.95)*smoothstep(.99988,.99993,m)*1.3;',
    ' c+=vec3(.55,.6,.72)*(pow(m,900.)*.6+pow(m,60.)*.16+pow(m,6.)*.04);',
    ' c+=vec3(.30,.20,.08)*exp(-abs(rd.y)*9.)*.25;',
    ' return c;}',
    'void main(){',
    ' vec2 p=vUV;float asp=uRes.x/uRes.y;vec2 q=(p-uHero)*vec2(asp,1.);',
    ' vec3 c=vec3(0.);float t=uTime;',
    ' if(uMode<7.5){',
    '  c=mix(vec3(.010,.008,.007),vec3(.040,.029,.021),clamp(p.y*.6+.25*p.x,0.,1.));',
    '  vec2 lp=vec2(.95,1.04);vec2 dl=(p-lp)*vec2(asp,1.);',
    '  c+=vec3(1.,.6,.28)*.30*exp(-length(dl)*2.3);',
    '  vec2 dir=normalize((uHero-lp)*vec2(asp,1.));float al=dot(dl,dir);float pe=length(dl-dir*al);',
    '  float cone=smoothstep(0.,.25,al)*exp(-pe*pe/(.012+al*al*.16))*exp(-al*.7);',
    '  float sm=fbm(q*1.5+vec2(t*.025,-t*.018));sm*=fbm(q*3.1-vec2(t*.04,0.)+3.)*1.7;',
    '  c+=vec3(1.,.66,.34)*cone*(.06+.22*sm);',
    '  c+=vec3(.55,.38,.24)*sm*.05*(.3+exp(-length(q)*1.2));',
    '  c+=vec3(.9,.55,.25)*.09*exp(-length(q*vec2(.9,.7))*1.5);',
    ' } else if(uMode<8.5){',
    '  float hz=.34;',
    '  vec3 top=vec3(.008,.010,.024),mid=vec3(.055,.036,.068),gold=vec3(.32,.19,.08);',
    '  if(p.y>=hz){c=mix(mid,top,smoothstep(hz,.95,p.y));',
    '   c+=gold*.38*exp(-(p.y-hz)*16.)*exp(-abs(p.x-uHero.x)*2.2);',
    '   c+=vec3(.12,.10,.16)*fbm(vec2(p.x*3.*asp+t*.02,p.y*9.))*.12*smoothstep(1.,.4,p.y);}',
    '  else{float d=hz-p.y;',
    '   c=mix(vec3(.006,.006,.010),mid*.55,exp(-d*12.));',
    '   c+=gold*.16*exp(-d*22.)*exp(-abs(p.x-uHero.x)*3.);',
    '   for(int i=0;i<7;i++){float fi=float(i);',
    '    float ly=hz-.0055*pow(fi+1.,1.55);float w=.0007+.00022*fi;',
    '    float ext=uK*(.10+.065*fi);float lx=abs(p.x-uHero.x);',
    '    float m=exp(-pow((p.y-ly)/w,2.))*smoothstep(ext,ext-.14,lx);',
    '    c+=vec3(.70,.78,.92)*m*.20*uK*(1.-fi*.09);}',
    '  }',
    '  c+=vec3(.70,.78,.92)*uK*.22*exp(-pow((p.y-hz)/.0010,2.))*smoothstep(uK*.45,uK*.45-.2,abs(p.x-uHero.x));',
    '  c+=vec3(.38,.05,.06)*.20*exp(-length(q)*1.3);',
    ' } else if(uMode<9.5){',
    '  float hz=.255;float side=smoothstep(.15,1.,p.x);',
    '  vec3 amber=vec3(.34,.18,.06),silver=vec3(.21,.23,.26);vec3 hc=mix(amber,silver,side);',
    '  if(p.y>hz){float h=p.y-hz;c=mix(hc*.50,vec3(.016,.020,.028),smoothstep(0.,.42,h));',
    '   float st=fbm(vec2(p.x*2.2*asp+t*.06,p.y*15.));c+=hc*.12*st*exp(-h*3.);}',
    '  else{float d=hz-p.y;float z=1./(d+.02);',
    '   float n=fbm(vec2((p.x-.5)*asp*z*.6+t*.18,z*.8));',
    '   c=mix(vec3(.010,.010,.012),hc*.32,exp(-d*13.))+hc*.07*n*exp(-d*4.);}',
    '  c+=amber*1.1*exp(-pow((p.y-hz-.0035)/.0015,2.))*(1.-side*.75);',
    '  c+=silver*1.3*exp(-pow((p.y-hz+.0035)/.0015,2.))*(.25+side*.75);',
    '  c+=vec3(.85,.92,1.)*uFlash*(.85*exp(-length(q)*1.7)+.10);',
    ' } else if(uMode<10.5){',
    '  c=mix(vec3(.007,.005,.004),vec3(.045,.026,.012),smoothstep(0.,1.,p.x)*.85);',
    '  c+=vec3(.5,.3,.12)*.10*exp(-length(q)*1.2);',
    '  c+=vec3(.35,.22,.10)*.05*fbm(q*2.+t*.02);',
    ' } else if(uMode<11.5){',
    '  vec4 a=uInvVP*vec4(p*2.-1.,-1.,1.);vec4 b=uInvVP*vec4(p*2.-1.,1.,1.);',
    '  vec3 ro=a.xyz/a.w;vec3 rd=normalize(b.xyz/b.w-ro);',
    '  if(rd.y<-.0005&&ro.y>uWaterY){',
    '   float th=(uWaterY-ro.y)/rd.y;vec3 hp=ro+rd*th;vec2 w=hp.xz;float rr=length(w);',
    '   vec2 g=vec2(0.);',
    '   g+=vec2(cos(w.x*1.3+t*.55),0.)*.035;g+=vec2(0.,cos(w.y*1.7-t*.45))*.03;',
    '   g+=vec2(cos((w.x+w.y)*2.6+t*.9))*.018;g+=vec2(cos(w.x*4.1-w.y*3.3-t*1.2))*.012;',
    '   g+=(w/max(rr,.001))*cos(rr*5.5-t*1.3)*.07*exp(-rr*.22);',
    '   g+=(vec2(vnoise(w*3.+t*.3),vnoise(w*3.-t*.3+7.))-.5)*.05;',
    '   vec3 n=normalize(vec3(-g.x,1.,-g.y));vec3 r=reflect(rd,n);',
    '   float fr=.03+.97*pow(1.-max(dot(-rd,n),0.),5.);',
    '   c=vec3(.004,.009,.017)+sky11(r)*fr*.9;',
    '   float mp=max(dot(r,uMoon),0.);c+=vec3(.75,.8,.9)*(pow(mp,300.)*.55+pow(mp,30.)*.035);',
    '   vec3 L=normalize(uGold-hp);c+=vec3(1.,.70,.30)*pow(max(dot(r,L),0.),70.)*1.1*exp(-rr*.12);',
    '   c+=vec3(1.,.74,.36)*.045*exp(-rr*.35);',
    '   float rings=smoothstep(.9,1.,sin(rr*5.5-t*1.3))*exp(-rr*.4)*.04;c+=vec3(.9,.7,.4)*rings;',
    '   c=mix(c,sky11(normalize(vec3(rd.x,.001,rd.z))),1.-exp(-th*.03));',
    '  } else {',
    '   c=sky11(rd);',
    '   vec2 sp=floor(p*uRes/2.5);float s=hash(sp);',
    '   c+=vec3(.8,.85,1.)*step(.9965,s)*(.35+.65*sin(t*(1.+s*3.)+s*40.))*smoothstep(.0,.25,rd.y)*.6;',
    '  }',
    ' } else if(uMode<20.5){',
    '  vec2 P=vec2(p.x*asp,p.y);vec3 acc=vec3(0.);',
    '  for(int i=0;i<7;i++){float fi=float(i);',
    '   vec2 o=vec2((.60+fi*.085+.02*sin(fi*5.))*asp,1.10+.03*sin(fi*3.));',
    '   vec2 d=normalize(vec2(-.36-.03*fi+.02*sin(t*.05+fi),-1.));',
    '   vec2 rel=P-o;float al=dot(rel,d);float pe=abs(rel.x*d.y-rel.y*d.x);',
    '   float w=.010+.014*fract(fi*.618)+al*.040;',
    '   float sh=.55+.45*vnoise(vec2(al*3.-t*.22,fi*7.));',
    '   float fl=.82+.18*sin(t*.6+fi*1.9);',
    '   acc+=(exp(-pe*pe/(w*w))+.25*exp(-pe*pe/(w*w*6.)))*smoothstep(0.,.25,al)*exp(-al*.65)*sh*fl*(.55+.45*fract(fi*.37+.2));}',
    '  c=vec3(1.,.74,.38)*acc*.95*uK;',
    '  c*=mix(.18,1.,smoothstep(uSafe-.16,uSafe+.12,p.x));',
    ' } else {',
    '  float sf=mix(.40,1.,smoothstep(uSafe-.24,uSafe+.05,p.x));',
    '  vec2 v=(p-vec2(.62,.5))*vec2(1.,1.2);float vig=1.-.55*smoothstep(.35,1.05,length(v));',
    '  gl_FragColor=vec4(vec3(sf*vig*uAlpha),1.);return;',
    ' }',
    ' c+=(hash(gl_FragCoord.xy+fract(t*7.)*91.)-.5)*.010;',
    ' gl_FragColor=vec4(max(c,0.),1.);',
    '}'
  ].join('\n');

  /* ---- textured surfaces: paper (0), glass plate (1), curved plate (2), apse (3), artifact (4) ---- */
  var VS_SHEET = [
    'attribute vec3 aPos;attribute vec2 aUV;attribute vec3 aNrm;attribute float aFace;',
    'uniform mat4 uModel,uVP;uniform float uMode,uTime,uRollE,uR0,uMirror,uWaterY;uniform vec3 uSize;uniform vec2 uCurve;',
    'varying vec2 vUV;varying vec3 vN,vW;varying float vAO,vFace,vMF;',
    'vec3 paperPos(vec2 uv,out float ao){',
    ' float W=uSize.x,H=uSize.y;vec3 p=vec3((uv.x-.5)*W,(.5-uv.y)*H,0.);ao=0.;',
    ' float s=(uv.y-uRollE)*H;',
    ' if(s>0.){float k=.12;float th=(exp(k*s/uR0)-1.)/k;float r=uR0/(1.+k*th);',
    '  float yE=(.5-uRollE)*H;p.y=yE-r*sin(th);p.z=r*(1.-cos(th));ao=clamp(th/6.2832,0.,1.);}',
    ' p.z+=.020*sin(uv.x*2.6+uTime*.55)*sin(uv.y*3.2+uTime*.42+1.3)+.008*sin(uv.x*5.+uv.y*4.+uTime*.9);',
    ' float cBR=smoothstep(.70,1.,uv.x)*smoothstep(.80,1.,uv.y);p.z+=.11*cBR*cBR*(.8+.2*sin(uTime*.7));',
    ' float cTL=smoothstep(.30,0.,uv.x)*smoothstep(.12,0.,uv.y);p.z+=.05*cTL*cTL;',
    ' return p;}',
    'void main(){',
    ' vec3 p;vec3 n;vAO=0.;vFace=aFace;',
    ' if(uMode<.5){float a0,a1,a2;p=paperPos(aUV,a0);',
    '  vec3 pu=paperPos(aUV+vec2(.002,0.),a1),pv=paperPos(aUV+vec2(0.,.002),a2);',
    '  n=normalize(cross(pv-p,pu-p));vAO=a0;',
    ' } else if(uMode<1.5||uMode>3.5){p=aPos*uSize;n=aNrm;',
    ' } else {',
    '  float x=(aUV.x-.5)*uSize.x,y=(.5-aUV.y)*uSize.y;float R=uCurve.x;float a=x/R;',
    '  p=vec3(R*sin(a),y,R*(1.-cos(a)));n=vec3(-sin(a),0.,cos(a));',
    '  float vt=max(uCurve.y-aUV.y,0.)/max(uCurve.y,.001);p.z+=vt*vt*uSize.z;n=normalize(n+vec3(0.,-vt*.8,0.));',
    ' }',
    ' vec4 w=uModel*vec4(p,1.);vMF=1.;',
    ' if(uMirror>.5){float dd=uWaterY-w.y;w.x+=sin(w.z*5.+uTime*1.7+w.y*3.)*.028*dd;vMF=exp(-dd*.45);}',
    ' vUV=aUV;vW=w.xyz;vN=mat3(uModel)*n;gl_Position=uVP*w;}'
  ].join('\n');

  var FS_SHEET = PREC + NOISE + [
    'varying vec2 vUV;varying vec3 vN,vW;varying float vAO,vFace,vMF;',
    'uniform sampler2D uTex;uniform float uTexOK,uMode,uTime,uFlash,uHover,uDim,uAlpha,uMirror;',
    'uniform vec3 uCam,uLamp,uSize;uniform vec4 uHL[4];uniform vec4 uHLp,uHLa,uShape;uniform vec2 uPar;',
    'vec3 tex(vec2 uv){return mix(vec3(.5),texture2D(uTex,uv).rgb,uTexOK);}',
    'void main(){',
    ' vec3 V=normalize(uCam-vW);vec3 N=normalize(vN);if(dot(N,V)<0.)N=-N;',
    ' vec3 col;float alpha=1.;',
    ' if(uMode<.5){',
    // ---------- paper
    '  vec3 paper=vec3(.93,.90,.83);vec3 base;',
    '  if(gl_FrontFacing){base=mix(paper,texture2D(uTex,vUV).rgb,uTexOK);}',
    '  else{vec3 bt=texture2D(uTex,vec2(1.-vUV.x,vUV.y)).rgb;base=paper*mix(1.,.93+.07*lum(bt),uTexOK)*.93;}',
    '  float fib=vnoise(vUV*vec2(420.,90.))*.5+vnoise(vUV*vec2(90.,600.))*.5;base*=.976+.048*fib;',
    '  base*=.985+.03*fbm(vUV*9.);',
    '  vec3 glow=vec3(0.);',
    '  if(gl_FrontFacing){',
    '   for(int i=0;i<4;i++){',
    '    vec4 r=uHL[i];float pr=i==0?uHLp.x:i==1?uHLp.y:i==2?uHLp.z:uHLp.w;',
    '    float am=i==0?uHLa.x:i==1?uHLa.y:i==2?uHLa.z:uHLa.w;',
    '    float fi=float(i);float wob=(vnoise(vec2(vUV.x*90.+fi*13.,fi))-.5)*.006;float e=.0035;',
    '    float band=smoothstep(r.y-e+wob,r.y+e+wob,vUV.y)*(1.-smoothstep(r.w-e-wob,r.w+e-wob,vUV.y));',
    '    float head=mix(r.x,r.z+.012,pr);',
    '    float cov=smoothstep(r.x-.006,r.x+.002,vUV.x)*(1.-smoothstep(head-.014,head,vUV.x))*(1.-smoothstep(r.z,r.z+.008,vUV.x));',
    '    float a=band*cov*step(.001,pr);',
    '    float streak=.80+.20*vnoise(vec2(vUV.x*40.+fi*5.,vUV.y*900.));',
    '    vec3 hc=i<2?vec3(1.,.70,.24):vec3(.34,.72,.86);',
    '    float ink=1.-smoothstep(.22,.62,lum(base));float amt=a*streak*am;',
    '    base=mix(base,base*hc*1.04,amt*.88*(1.-ink));',
    '    glow+=hc*amt*(1.-ink)*.10;',
    '    glow+=hc*a*exp(-pow((vUV.x-head)/.010,2.))*.45*step(pr,.999)*(1.-ink);',
    '   }',
    '  }',
    '  vec3 L=normalize(uLamp-vW);float dif=max(dot(N,L),0.);float wrap=.40+.70*dif;',
    '  float d=length(uLamp-vW);float att=1.35/(1.+.030*d*d);',
    '  float ch=mix(.80,1.06,smoothstep(-1.6,1.6,dot(vW.xy,vec2(.6,.8))));',
    '  vec3 H=normalize(L+V);float spec=pow(max(dot(N,H),0.),24.)*.05;',
    '  vec3 lc=vec3(1.,.89,.72);',
    '  col=base*lc*wrap*att*ch+lc*spec;col*=1.-.60*vAO;col+=glow;',
    '  float ed=min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y));float dk=.003+.004*vnoise(vUV*170.);',
    '  if(ed<dk)discard;col*=mix(.80,1.,smoothstep(dk,dk+.014,ed));',
    ' } else if(uMode<1.5){',
    // ---------- silver-gelatin glass plate
    '  float fr=pow(1.-abs(dot(N,V)),3.);',
    '  float sw=mod(uTime*.09,2.8)-.7;',
    '  if(vFace<.5){',
    '   vec2 uv=vUV;float b=uShape.x;vec2 iuv=(uv-b)/(1.-2.*b);',
    '   float ed=min(min(iuv.x,1.-iuv.x),min(iuv.y,1.-iuv.y));',
    '   float em=smoothstep(0.,.014,ed+(vnoise(iuv*90.)-.5)*.010);',
    '   vec2 ca=(iuv-.5)*.006*(1.-smoothstep(0.,.06,ed));',
    '   vec3 L3=vec3(lum(tex(iuv+ca)),lum(tex(iuv)),lum(tex(iuv-ca)));L3=smoothstep(.02,.98,L3);',
    '   vec3 silver=mix(vec3(.030,.027,.026),vec3(1.,.94,.83),L3);',
    '   float sheen=exp(-pow((uv.x*.8+uv.y*.6-sw)*6.,2.))*.13;',
    '   vec3 img=silver*(.93+.07*N.z)+vec3(1.,.95,.86)*(sheen+fr*.22);',
    '   vec3 glass=vec3(.05,.075,.075)+vec3(.55,.72,.70)*fr*.6+vec3(.9,.95,.9)*sheen*.8;',
    '   col=mix(glass,img,em);alpha=mix(.05+fr*.25+sheen*.5,.975,em);',
    '   float od=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));',
    '   float gl=exp(-od*220.)*exp(-pow((uv.x*.8+uv.y*.6-sw)*2.5,2.));',
    '   col+=vec3(.85,.95,.92)*gl*.45;alpha=max(alpha,gl*.6);',
    '  } else if(vFace<1.5){col=vec3(.02,.04,.04)+vec3(.4,.55,.5)*fr*.3;alpha=.35;}',
    '  else{col=vec3(.20,.32,.30)*(.25+fr)+vec3(.9,1.,.95)*pow(fr,3.)*.4;alpha=.18+fr*.4;}',
    '  col*=uDim;',
    ' } else if(uMode<2.5){',
    // ---------- curved archival projection plate (1948)
    '  vec2 uv=vUV;',
    '  float dep=smoothstep(.40,1.,uv.y)*.9-.35*smoothstep(.30,0.,length((uv-vec2(.44,.17))*vec2(1.,1.3)));',
    '  vec2 suv=clamp(uv+uPar*(dep-.3),0.,1.);',
    '  float L=lum(tex(suv));L=smoothstep(.02,.96,L);L=mix(L,L*L*(3.-2.*L),.40);',
    '  col=mix(vec3(.022,.025,.030),vec3(1.,.955,.885),L);',
    '  col*=.965+.035*sin(uTime*21.+sin(uTime*7.)*2.);',
    '  col+=(hash(gl_FragCoord.xy*.5+fract(uTime*24.)*vec2(37.,11.))-.5)*.05;',
    '  col+=step(.9986,hash(vec2(floor(uv.x*700.),floor(uTime*12.))))*.10*smoothstep(.2,.8,hash(vec2(floor(uTime*12.),3.)));',
    '  col*=.84+.16*max(dot(N,V),0.);',
    '  float f=uFlash;col=1.-(1.-col)*(1.-f*.93);col=mix(col,vec3(.93,.97,1.),f*.35);',
    '  float ed=min(min(uv.x,1.-uv.x)*1.4,min(uv.y,1.-uv.y));',
    '  float fe=smoothstep(0.,.10,ed+(fbm(uv*7.)-.5)*.018);',
    '  col=mix(vec3(.03,.036,.042),col,smoothstep(0.,.5,fe));alpha=fe*uDim;',
    ' } else if(uMode<3.5){',
    // ---------- vaulted basilica apse
    '  vec3 t=tex(vUV);col=pow(max(t,0.),vec3(.92,.98,1.12))*vec3(1.10,.98,.80);',
    '  col=mix(col,vec3(lum(col))*vec3(1.1,.95,.75),.15);',
    '  float n=fbm(vUV*vec2(6.,4.)+uTime*.02);',
    '  float ex=min(vUV.x,1.-vUV.x),ey=min(vUV.y,1.-vUV.y);',
    '  float fe=smoothstep(0.,.20,ex+(n-.5)*.12)*smoothstep(0.,.15,ey+(n-.5)*.08);',
    '  col*=mix(.45,1.,smoothstep(.0,.45,vUV.x));',
    '  col*=.95+.05*vnoise(vec2(uTime*2.,vUV.y*3.));',
    '  col*=.80+.20*max(dot(N,V),0.);',
    '  col*=uDim;alpha=fe;',
    ' } else {',
    // ---------- artifact shard (finale)
    '  vec2 hs=uSize.xy*.5;vec2 p=(vUV-.5)*uSize.xy;p.y=-p.y;float rad=.03;',
    '  vec2 dq=abs(p)-(hs-rad);float sd=length(max(dq,0.))+min(max(dq.x,dq.y),0.)-rad;',
    '  vec2 cs=vec2(uShape.z>.5?1.:-1.,uShape.w>.5?1.:-1.);',
    '  float chm=dot(p*cs,vec2(.7071))-(hs.x+hs.y)*.7071+uShape.y;sd=max(sd,chm);',
    '  if(sd>0.)discard;',
    '  float bev=smoothstep(-.016,0.,sd);',
    '  vec3 t=tex(vUV);',
    '  float fr=pow(1.-abs(dot(N,V)),2.5);',
    '  col=t*(.90+.10*uHover);',
    '  col=mix(col,col*.55+vec3(1.,.80,.45)*.45,bev*.75);',
    '  col+=vec3(1.,.82,.5)*exp(sd/.003)*.55;',
    '  float sw=fract(uTime*.07+uShape.x)*2.6-.8;',
    '  col+=vec3(1.,.93,.8)*exp(-pow((vUV.x*.7+vUV.y*.7-sw)*5.,2.))*.07;',
    '  col+=vec3(.9,.85,.7)*fr*.2;',
    '  col*=uDim;col+=vec3(1.,.80,.42)*uHover*.06;',
    '  alpha=uAlpha;',
    ' }',
    ' if(uMirror>.5){col*=vec3(.34,.38,.48)*vMF;}',
    ' gl_FragColor=vec4(col,alpha*(uMode>3.5?1.:uAlpha));',
    '}'
  ].join('\n');

  /* ---- lit metal: medallion shards & astrolabe/nostra-aetate rings ---- */
  var VS_LIT = [
    'attribute vec3 aPos,aNrm,aCtr,aBary;attribute vec4 aSeed;',
    'uniform mat4 uModel,uVP;uniform float uBreak,uTime,uMirror,uWaterY,uAnim;',
    'varying vec3 vN,vW,vBary;varying vec4 vSeed;varying float vR,vMF;',
    'vec3 rot(vec3 v,vec3 ax,float a){float c=cos(a),s=sin(a);return v*c+cross(ax,v)*s+ax*dot(ax,v)*(1.-c);}',
    'void main(){',
    ' vec3 p=aPos,n=aNrm,c=aCtr;',
    ' if(uAnim>.5){',
    '  float b=uBreak;vec3 ax=normalize(aSeed.xyz*2.-1.+vec3(.001,.002,.003));',
    '  float ang=b*(.35+aSeed.x*1.5)+b*.10*sin(uTime*.35+aSeed.y*12.);',
    '  p=rot(p,ax,ang);n=rot(n,ax,ang);',
    '  float rr=length(c.xy);vec2 dir=c.xy/max(rr,.0001);',
    '  vec3 off=vec3(dir*b*(.16+.42*aSeed.y)*(.55+rr*.5),-b*(.05+.45*aSeed.z));',
    '  off.y+=b*.05*sin(uTime*.5+aSeed.x*20.);off.x+=b*.03*cos(uTime*.4+aSeed.z*17.);',
    '  c+=off;',
    ' }',
    ' vec4 w=uModel*vec4(c+p,1.);vMF=1.;',
    ' if(uMirror>.5){float dd=uWaterY-w.y;w.x+=sin(w.z*5.+uTime*1.7+w.y*3.)*.028*dd;vMF=exp(-dd*.45);}',
    ' vW=w.xyz;vN=mat3(uModel)*n;vBary=aBary;vSeed=aSeed;vR=length(aCtr.xy);',
    ' gl_Position=uVP*w;}'
  ].join('\n');
  var FS_LIT = PREC + [
    'varying vec3 vN,vW,vBary;varying vec4 vSeed;varying float vR,vMF;',
    'uniform vec3 uCam,uLight,uTint;uniform float uCrack,uCrackR,uMolten,uEmit,uMirror,uAlpha,uTime;',
    'void main(){',
    ' vec3 V=normalize(uCam-vW);vec3 N=normalize(vN);if(dot(N,V)<0.)N=-N;',
    ' vec3 L=normalize(uLight-vW);vec3 R=reflect(-V,N);',
    ' vec3 env=mix(vec3(.04,.025,.035),vec3(.9,.68,.42),smoothstep(-.3,.6,R.y))',
    '  +vec3(1.,.9,.7)*pow(max(dot(R,normalize(vec3(.4,.7,.6))),0.),24.)*1.6;',
    ' env*=.75+.35*sin(R.x*9.+R.y*6.+R.z*4.);',
    ' float dif=max(dot(N,L),0.);float spec=pow(max(dot(reflect(-L,N),V),0.),48.);',
    ' float fr=pow(1.-max(dot(N,V),0.),4.);float k=vSeed.w;vec3 col;',
    ' if(k<.5){vec3 g=vec3(.95,.68,.28);col=g*(.06+.32*dif)+g*env*.60+vec3(1.,.9,.7)*spec*1.5+g*fr*.5;}',
    ' else if(k<1.5){col=vec3(.012,.012,.018)*(.5+dif)+env*vec3(.25,.22,.3)*(.12+fr*.9)+vec3(.9,.85,1.)*spec*.9;}',
    ' else if(k<2.5){vec3 g=vec3(.62,.40,.16);col=g*(.05+.35*dif)+g*env*.55+vec3(1.,.85,.6)*spec*1.+g*fr*.4;}',
    ' else{vec3 g=uTint;col=g*(.12+.45*dif)+g*env*.35+vec3(1.,.92,.75)*spec*.9+g*uEmit+g*fr*.8*uEmit;}',
    ' if(k<2.5){float gr=sin(vR*95.+sin(atan(vW.y,vW.x)*12.)*2.);col*=.80+.20*gr;',
    '  float hm=sin(vW.x*37.+sin(vW.y*29.)*2.)*sin(vW.y*41.+sin(vW.x*23.)*2.);col*=.88+.12*hm;',
    '  float edF=min(min(vBary.x,vBary.y),vBary.z);float bevel=smoothstep(.10,.0,edF)*step(.001,edF+step(.5,vBary.y)*0.);',
    '  col+=vec3(1.,.86,.55)*bevel*(.35+1.2*spec)*(k<.5||k>1.5?1.:.5);',
    '  vec3 L2=normalize(vec3(-3.,1.,-1.)-vW);col+=vec3(.55,.65,.95)*pow(max(dot(reflect(-L2,N),V),0.),16.)*.5;',
    ' }',
    ' float ed=min(min(vBary.x,vBary.y),vBary.z);',
    ' float front=smoothstep(uCrackR,uCrackR-.3,vR);float line=smoothstep(.05,0.,ed);',
    ' col+=vec3(1.,.86,.55)*line*(uCrack*front*3.+uMolten);',
    ' if(uMirror>.5)col*=vec3(.32,.36,.46)*vMF;',
    ' gl_FragColor=vec4(col,uAlpha);}'
  ].join('\n');

  /* ---- points: dust, embers, arch/key silhouettes, motes, sparks ---- */
  var VS_PTS = [
    'attribute vec4 aS,aT;',
    'uniform mat4 uVP;uniform float uMode,uTime,uEnter,uPx,uMaxPt,uLayer,uK;',
    'varying vec4 vCol;varying float vType;',
    'void main(){',
    ' vec3 p;float sz;vec4 c;vType=0.;float t=uTime;',
    ' float tw=.5+.5*sin(t*(.6+aS.w*1.3)+aS.x*30.);',
    ' if(uMode<7.5){',
    '  p=vec3(aS.x*3.6-1.6,mod(aS.y*3.2+t*.022*(.4+aS.w),3.2)-1.6,aS.z*2.4-.9);',
    '  p.x+=sin(t*.21+aS.w*20.)*.08;p.z+=cos(t*.17+aS.x*15.)*.06;',
    '  sz=.006+.012*aT.y;c=vec4(1.,.78,.5,(.20+.55*tw)*smoothstep(-1.8,1.6,p.x+p.y));',
    ' } else if(uMode<8.5){',
    '  p=vec3(aS.x*5.-2.5,mod(aS.y*3.4+t*.015,3.4)-1.7,-aS.z*2.-.3);',
    '  p.x+=sin(t*.2+aS.w*20.)*.1;sz=.006+.010*aT.y;',
    '  c=vec4(mix(vec3(.75,.8,.9),vec3(1.,.8,.45),step(.6,aS.w)),.15+.45*tw);',
    ' } else if(uMode<9.5){',
    '  float layer=aT.w;',
    '  if(abs(layer-uLayer)>.5){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}',
    '  vType=aT.x;float sp=.06+.12*aS.w;float span=10.;',
    '  float x=mod(aS.x*span-t*sp,span)-span*.42;float y,z;',
    '  if(vType>.5){y=mod(aS.y*3.2+t*.030,3.2)-1.9;z=-1.2-aS.z*2.6;sp*=.5;',
    '   x=mod(aS.x*span-t*.05,span)-span*.42;}',
    '  else if(layer<.5){y=-.92-aS.y*.70;z=.2+aS.z*1.4;}',
    '  else{y=-1.4+aS.y*2.9;z=-2.2-aS.z*4.;}',
    '  p=vec3(x+sin(t*.3+aS.z*9.)*.1,y+sin(t*.5+aS.x*7.)*.05,z);',
    '  vec3 col=mix(vec3(1.,.62,.26),vec3(.80,.85,.92),step(.55,aS.z));',
    '  float edge=smoothstep(-span*.42,-span*.42+1.,x)*smoothstep(span*.58,span*.58-1.,x);',
    '  if(vType>.5){sz=.16+.12*aT.y;c=vec4(col,(.40+.25*tw)*edge*smoothstep(-1.9,-1.3,y)*smoothstep(1.3,.6,y));}',
    '  else{sz=(layer<.5?.022:.045)+(layer<.5?.040:.07)*aT.y*aT.y;c=vec4(col*1.3,(.35+.65*tw)*edge);}',
    '  c.a*=uK;',
    ' } else if(uMode<10.5){',
    '  p=vec3(aS.x*5.4-2.4,mod(aS.y*4.+t*(.03+.05*aS.w),4.)-2.,aS.z*2.6-.6);',
    '  p.x+=sin(t*.25+aS.w*20.)*.12;p.z+=cos(t*.2+aS.x*13.)*.08;',
    '  sz=.012+.026*aT.y;c=vec4(1.6,1.2,.65,(.25+.75*tw*tw)*smoothstep(-2.,-1.4,p.y)*smoothstep(2.,1.4,p.y)*uK);',
    ' } else {',
    '  float a=aS.x*6.2832+t*(.05+.05*aS.w);float r=1.2+aS.y*1.6;',
    '  p=vec3(cos(a)*r,(aS.z-.5)*2.4,sin(a)*r*.7);sz=.010+.016*aT.y;',
    '  c=vec4(1.,.80,.45,(.15+.6*tw*tw)*uK);',
    ' }',
    ' gl_Position=uVP*vec4(p,1.);',
    ' if(uMode>8.5&&uMode<9.5)c.a*=mix(.25,1.,smoothstep(-.40,-.05,gl_Position.x/gl_Position.w));',
    ' gl_PointSize=clamp(sz*uPx/gl_Position.w,1.,uMaxPt);',
    ' vCol=c;}'
  ].join('\n');
  var FS_PTS = PREC + [
    'varying vec4 vCol;varying float vType;',
    'void main(){vec2 c=gl_PointCoord*2.-1.;c.y=-c.y;float a;',
    ' if(vType<.5){float r=dot(c,c);a=(exp(-r*4.)+exp(-r*30.)*.6)*step(r,1.);}',
    ' else if(vType<1.5){',
    '  vec2 q=c*1.15;float dR=max(abs(q.x)-.46,abs(q.y+.30)-.58);float dC=length(q-vec2(0.,.26))-.46;',
    '  float d=q.y>.26?dC:dR;float o=abs(d)-.035;',
    '  float key=max(abs(q.x)-.07,abs(q.y-.38)-.09);',
    '  a=smoothstep(.05,0.,min(o,key))+.18*smoothstep(.04,-.04,d);',
    ' } else {',
    '  vec2 q=c*1.15;float bow=abs(length(q-vec2(0.,.48))-.26)-.06;',
    '  float sh=max(abs(q.x)-.055,abs(q.y+.18)-.52);',
    '  float t1=max(abs(q.x-.14)-.10,abs(q.y+.62)-.05);float t2=max(abs(q.x-.12)-.08,abs(q.y+.44)-.04);',
    '  a=smoothstep(.04,-.02,min(min(bow,sh),min(t1,t2)));',
    ' }',
    ' gl_FragColor=vec4(vCol.rgb*a*vCol.a,1.);}'
  ].join('\n');

  /* ---- additive ribbons & glow sprites (filaments, beams, halos, flashes) ---- */
  var VS_RIB = 'attribute vec3 aPos;attribute vec2 aUV;attribute vec4 aCol;uniform mat4 uVP;varying vec2 vUV;varying vec4 vCol;' +
    'void main(){vUV=aUV;vCol=aCol;gl_Position=uVP*vec4(aPos,1.);}';
  var FS_RIB = PREC + [
    'varying vec2 vUV;varying vec4 vCol;uniform float uKind;',
    'void main(){float a;',
    ' if(uKind<.5){float x=(vUV.x-.5)*2.;a=(exp(-x*x*5.)*.45+exp(-x*x*50.)*.8)*smoothstep(0.,.06,vUV.y)*smoothstep(1.,.80,vUV.y);}',
    ' else{float r=length(vUV-.5)*2.;a=exp(-r*r*3.5)*(1.-smoothstep(.8,1.,r))+exp(-r*r*30.)*.3;}',
    ' gl_FragColor=vec4(vCol.rgb*a*vCol.a,1.);}'
  ].join('\n');

  /* ============================================================ module */
  function create(gl, assets, shared) {
    shared = shared || {};
    assets = assets || [];
    var disposed = false;
    var buffers = [], programs = [];
    var maxPt = 64;
    try { var pr = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE); if (pr && pr[1]) maxPt = pr[1]; } catch (e) { /* default */ }

    function compile(vsSrc, fsSrc, name) {
      function sh(type, src) {
        var s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          var log = gl.getShaderInfoLog(s); gl.deleteShader(s);
          throw new Error('[HOC modern] ' + name + ' shader: ' + log);
        }
        return s;
      }
      var p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, vsSrc), f = sh(gl.FRAGMENT_SHADER, fsSrc);
      gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
      gl.deleteShader(v); gl.deleteShader(f);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('[HOC modern] ' + name + ' link: ' + gl.getProgramInfoLog(p));
      var uc = {}, ac = {};
      var P = {
        prog: p,
        u: function (n) { if (!(n in uc)) uc[n] = gl.getUniformLocation(p, n); return uc[n]; },
        a: function (n) { if (!(n in ac)) ac[n] = gl.getAttribLocation(p, n); return ac[n]; }
      };
      programs.push(p);
      return P;
    }
    function mkbuf(data, usage) {
      var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); buffers.push(b); return b;
    }

    var P_BG = compile(VS_FULL, FS_BG, 'bg');
    var P_SHEET = compile(VS_SHEET, FS_SHEET, 'sheet');
    var P_LIT = compile(VS_LIT, FS_LIT, 'lit');
    var P_PTS = compile(VS_PTS, FS_PTS, 'pts');
    var P_RIB = compile(VS_RIB, FS_RIB, 'rib');

    /* ---------------------------------------------------------- meshes */
    var L_SHEET = [['aPos', 3], ['aUV', 2], ['aNrm', 3], ['aFace', 1]];
    var L_LIT = [['aPos', 3], ['aNrm', 3], ['aCtr', 3], ['aSeed', 4], ['aBary', 3]];
    var L_PTS = [['aS', 4], ['aT', 4]];
    var L_RIB = [['aPos', 3], ['aUV', 2], ['aCol', 4]];
    function mesh(arr, layout) {
      var stride = 0; layout.forEach(function (l) { stride += l[1]; });
      return { buf: mkbuf(new Float32Array(arr)), count: arr.length / stride, layout: layout, stride: stride };
    }

    var quadFS = mesh([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1], [['aP', 2]]);

    function gridArr(nx, ny) {
      var a = [];
      function v(i, j) { var u = i / nx, w = j / ny; a.push(u - 0.5, 0.5 - w, 0.5, u, w, 0, 0, 1, 0); }
      for (var j = 0; j < ny; j++) for (var i = 0; i < nx; i++) {
        v(i, j); v(i, j + 1); v(i + 1, j); v(i + 1, j); v(i, j + 1); v(i + 1, j + 1);
      }
      return a;
    }
    var gridPaper = mesh(gridArr(48, 96), L_SHEET);
    var gridCurve = mesh(gridArr(64, 32), L_SHEET);
    var gridQuad = mesh(gridArr(1, 1), L_SHEET);

    // unit slab: front face (z=+.5, face 0, textured), back (face 1), 4 sides (face 2)
    var slab = (function () {
      var a = gridArr(1, 1);
      function quad(p0, p1, p2, p3, n, face) {
        [p0, p1, p2, p2, p1, p3].forEach(function (p, k) {
          var uv = [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]][k];
          a.push(p[0], p[1], p[2], uv[0], uv[1], n[0], n[1], n[2], face);
        });
      }
      var h = 0.5;
      quad([h, h, -h], [h, -h, -h], [-h, h, -h], [-h, -h, -h], [0, 0, -1], 1);
      quad([-h, h, -h], [-h, h, h], [h, h, -h], [h, h, h], [0, 1, 0], 2);
      quad([-h, -h, h], [-h, -h, -h], [h, -h, h], [h, -h, -h], [0, -1, 0], 2);
      quad([h, h, h], [h, -h, h], [h, h, -h], [h, -h, -h], [1, 0, 0], 2);
      quad([-h, h, -h], [-h, -h, -h], [-h, h, h], [-h, -h, h], [-1, 0, 0], 2);
      return mesh(a, L_SHEET);
    })();

    // 12-point Ottoman star medallion: 48 extruded faceted shards
    var medallion = (function () {
      var a = [], R1 = 1.40, R2 = 0.86, Q = 0.50, TH = 0.036, r = rng(1924);
      function pt(rad, ang) { return [rad * Math.cos(ang), rad * Math.sin(ang)]; }
      function relief(p) { var d = Math.sqrt(p[0] * p[0] + p[1] * p[1]); return 0.07 * (1 - d / R1); }
      function shard(P0, P1, P2, kind) {
        var c = [(P0[0] + P1[0] + P2[0]) / 3, (P0[1] + P1[1] + P2[1]) / 3, 0];
        var seed = [r(), r(), r(), kind];
        var F = [P0, P1, P2].map(function (p) { return [p[0], p[1], TH / 2 + relief(p)]; });
        var B = [P0, P1, P2].map(function (p) { return [p[0], p[1], -TH / 2]; });
        function tri(v0, v1, v2, b0, b1, b2, nOverride) {
          var n = nOverride || v3norm(v3cross(v3sub(v1, v0), v3sub(v2, v0)));
          [[v0, b0], [v1, b1], [v2, b2]].forEach(function (vb) {
            var v = vb[0];
            a.push(v[0] - c[0], v[1] - c[1], v[2] - c[2], n[0], n[1], n[2], c[0], c[1], c[2],
              seed[0], seed[1], seed[2], seed[3], vb[1][0], vb[1][1], vb[1][2]);
          });
        }
        // ensure CCW front
        var cr = (P1[0] - P0[0]) * (P2[1] - P0[1]) - (P1[1] - P0[1]) * (P2[0] - P0[0]);
        if (cr < 0) { var tF = F[1]; F[1] = F[2]; F[2] = tF; var tB = B[1]; B[1] = B[2]; B[2] = tB; }
        tri(F[0], F[1], F[2], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
        tri(B[0], B[2], B[1], [1, 0, 0], [0, 0, 1], [0, 1, 0]);
        for (var e = 0; e < 3; e++) {
          var i0 = e, i1 = (e + 1) % 3;
          var n = v3norm(v3cross(v3sub(F[i1], F[i0]), v3sub(B[i0], F[i0])));
          var Z = [0, 1, 1];
          tri(F[i0], B[i0], F[i1], Z, Z, Z, v3mul(n, -1));
          tri(F[i1], B[i0], B[i1], Z, Z, Z, v3mul(n, -1));
        }
      }
      var s = TAU / 12;
      for (var k = 0; k < 12; k++) {
        var ak = k * s, bk = ak + s / 2, bkm = ak - s / 2;
        var tip = pt(R1, ak), Ik = pt(R2, bk), Ikm = pt(R2, bkm), Qk = pt(Q, ak), Qk1 = pt(Q, ak + s);
        shard(tip, Ikm, Ik, 0);              // star spike (gold)
        shard(Qk, Ikm, Ik, 1);               // obsidian lozenge
        shard(Qk, Ik, Qk1, 2);               // antique gold
        shard([0, 0], Qk, Qk1, k % 2 ? 0 : 1); // central rosette
      }
      return mesh(a, L_LIT);
    })();

    function torusArr(a, R, rr, nu, nv, kind, xf) {
      function V(i, j) {
        var u = i / nu * TAU, w = j / nv * TAU;
        var cx = Math.cos(u), sy = Math.sin(u);
        var p = [(R + rr * Math.cos(w)) * cx, (R + rr * Math.cos(w)) * sy, rr * Math.sin(w)];
        var n = [Math.cos(w) * cx, Math.cos(w) * sy, Math.sin(w)];
        return [p, n];
      }
      for (var i = 0; i < nu; i++) for (var j = 0; j < nv; j++) {
        var q = [V(i, j), V(i + 1, j), V(i, j + 1), V(i + 1, j + 1)];
        [q[0], q[1], q[2], q[2], q[1], q[3]].forEach(function (pn) {
          var p = xf ? xf(pn[0]) : pn[0];
          a.push(p[0], p[1], p[2], pn[1][0], pn[1][1], pn[1][2], 0, 0, 0, 0, 0, 0, kind, 1, 1, 1);
        });
      }
    }
    function boxArr(a, c, ex, ang, kind) {
      // box centered at c (in ring plane), rotated by ang around z
      var co = Math.cos(ang), si = Math.sin(ang);
      function T(p) { return [c[0] + p[0] * co - p[1] * si, c[1] + p[0] * si + p[1] * co, c[2] + p[2]]; }
      function Tn(n) { return [n[0] * co - n[1] * si, n[0] * si + n[1] * co, n[2]]; }
      var F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      F.forEach(function (n) {
        var u = n[0] ? [0, 1, 0] : [1, 0, 0], v = v3cross(n, u);
        var pts = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(function (s) {
          return [(n[0] + u[0] * s[0] + v[0] * s[1]) * ex[0], (n[1] + u[1] * s[0] + v[1] * s[1]) * ex[1], (n[2] + u[2] * s[0] + v[2] * s[1]) * ex[2]];
        });
        [pts[0], pts[1], pts[2], pts[2], pts[1], pts[3]].forEach(function (p) {
          var P = T(p), N = Tn(n);
          a.push(P[0], P[1], P[2], N[0], N[1], N[2], 0, 0, 0, 0, 0, 0, kind, 1, 1, 1);
        });
      });
    }
    function astroRing(R, ticks, seed) {
      var a = [];
      torusArr(a, R, 0.020, 160, 8, 3);
      torusArr(a, R - 0.075, 0.008, 160, 6, 3);
      for (var i = 0; i < ticks; i++) {
        var ang = i / ticks * TAU, major = i % (ticks / 12) === 0;
        var len = major ? 0.11 : 0.05, rr = R - 0.035 - len / 2 + 0.01;
        boxArr(a, [rr * Math.cos(ang), rr * Math.sin(ang), 0], [len / 2, major ? 0.009 : 0.005, 0.006], ang, 3);
      }
      return mesh(a, L_LIT);
    }
    var ringA = astroRing(2.45, 72, 1);
    var ringB = astroRing(2.2, 36, 2);
    var ringC = (function () { var a = []; torusArr(a, 0.42, 0.012, 64, 6, 3); return mesh(a, L_LIT); })();
    var ringFaith = (function () { var a = []; torusArr(a, 0.46, 0.0085, 128, 8, 3); return mesh(a, L_LIT); })();

    function ptsMesh(n, seed, fn) {
      var r = rng(seed), a = [];
      for (var i = 0; i < n; i++) { var x = fn(i, r); a.push(r(), r(), r(), r(), x[0], x[1], x[2], x[3]); }
      return mesh(a, L_PTS);
    }
    var ptsDust7 = ptsMesh(160, 7, function (i, r) { return [0, r(), 0, 0]; });
    var ptsDust8 = ptsMesh(90, 8, function (i, r) { return [0, r(), 0, 0]; });
    // 140 embers (70 near, 70 distant) + 16 rising arch/key light-silhouettes (distant layer)
    var ptsEmbers = ptsMesh(156, 9, function (i, r) {
      if (i < 140) return [0, r(), 0, i < 70 ? 0 : 1];
      return [i % 2 ? 2 : 1, r(), 0, 1];
    });
    var ptsMotes = ptsMesh(220, 10, function (i, r) { return [0, r(), 0, 0]; });
    var ptsSparks = ptsMesh(90, 11, function (i, r) { return [0, r(), 0, 0]; });

    var ribBuf = mkbuf(new Float32Array(9 * 6 * 64), gl.DYNAMIC_DRAW);

    /* -------------------------------------------------- draw helpers */
    var enabled = [];
    function bindMesh(P, m) {
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
      var off = 0, used = [];
      for (var i = 0; i < m.layout.length; i++) {
        var loc = P.a(m.layout[i][0]);
        if (loc >= 0) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, m.layout[i][1], gl.FLOAT, false, m.stride * 4, off * 4);
          used.push(loc);
        }
        off += m.layout[i][1];
      }
      for (var k = 0; k < enabled.length; k++) if (used.indexOf(enabled[k]) < 0) gl.disableVertexAttribArray(enabled[k]);
      enabled = used;
    }
    function draw(P, m, prim) { bindMesh(P, m); gl.drawArrays(prim === undefined ? gl.TRIANGLES : prim, 0, m.count); }
    function U1(P, n, v) { gl.uniform1f(P.u(n), v); }
    function U2(P, n, a, b) { gl.uniform2f(P.u(n), a, b); }
    function U3(P, n, v) { gl.uniform3f(P.u(n), v[0], v[1], v[2]); }
    function U4(P, n, v) { gl.uniform4f(P.u(n), v[0], v[1], v[2], v[3]); }
    function UM(P, n, m) { gl.uniformMatrix4fv(P.u(n), false, m); }

    function blendAlpha() { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); }
    function blendAdd() { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); }
    function blendMul() { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); }

    function texOK(i) { return !!(shared.textures && shared.textures[i]) && shared.ready !== false; }
    function bindTex(P, i) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, (shared.textures && shared.textures[i]) || null);
      gl.uniform1i(P.u('uTex'), 0);
      U1(P, 'uTexOK', texOK(i) ? 1 : 0);
    }
    function aspectOf(i) {
      var im = shared.images && shared.images[i];
      if (im && im.naturalWidth) return im.naturalWidth / im.naturalHeight;
      if (assets[i] && assets[i].aspect) return assets[i].aspect;
      return [0.75, 1.5, 1.844, 1.595, 1.547, 0.760, 0.742, 1.501, 1.501][i] || 1;
    }

    /* -------------------------------------------------- frame context */
    var F = {}; // per-frame: W,H,asp,t,e,st,cam
    var hitCache = null;
    var hover = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    var lastT = null;

    function setupCamera(o) {
      // o: fov, eye, target, cx, cy (screen 0..1, top-left origin)
      var sx = 2 * o.cx - 1, sy = 1 - 2 * o.cy;
      var view = lookAt(o.eye, o.target, [0, 1, 0]);
      var proj = persp(o.fov, F.asp, o.near || 0.1, o.far || 80, sx, sy);
      var vp = mmul(proj, view);
      F.cam = { view: view, proj: proj, vp: vp, eye: o.eye, cx: o.cx, cy: o.cy, fov: o.fov,
        right: [view[0], view[4], view[8]], up: [view[1], view[5], view[9]] };
      F.pxScale = F.H / (2 * Math.tan(o.fov / 2));
      return F.cam;
    }
    // distance so an object of half-extents (hw, hh) centred on the view axis fits
    function fitDist(hw, hh, fov, cx, fy, leftBound) {
      var tanH = Math.tan(fov / 2);
      var fx = 2 * Math.min(cx - (leftBound === undefined ? F.safe + 0.01 : leftBound), 0.985 - cx);
      fx = Math.max(fx, 0.25);
      return Math.max(hw / (fx * tanH * F.asp), hh / (fy * tanH));
    }
    function heroX() { return clamp(F.safe + (0.985 - F.safe) * 0.5, 0.5, 0.8); }

    function drawBG(mode, extra) {
      gl.useProgram(P_BG.prog);
      U2(P_BG, 'uRes', F.W, F.H);
      U2(P_BG, 'uHero', F.cam ? F.cam.cx : 0.7, F.cam ? 1 - F.cam.cy : 0.5);
      U1(P_BG, 'uTime', F.t); U1(P_BG, 'uEnter', F.e); U1(P_BG, 'uMode', mode);
      U1(P_BG, 'uSafe', F.safe); U1(P_BG, 'uAlpha', F.alpha);
      extra = extra || {};
      U1(P_BG, 'uFlash', extra.flash || 0); U1(P_BG, 'uK', extra.k === undefined ? 1 : extra.k);
      U1(P_BG, 'uWaterY', extra.waterY || 0);
      UM(P_BG, 'uInvVP', extra.invVP || m4());
      U3(P_BG, 'uMoon', extra.moon || [0, 1, 0]); U3(P_BG, 'uGold', extra.gold || [0, 0, 0]);
      draw(P_BG, quadFS);
    }
    function sheetCommon(mode, model, o) {
      var P = P_SHEET;
      gl.useProgram(P.prog);
      UM(P, 'uVP', F.cam.vp); UM(P, 'uModel', model);
      U1(P, 'uMode', mode); U1(P, 'uTime', F.t);
      U3(P, 'uCam', F.cam.eye);
      U3(P, 'uSize', o.size || [1, 1, 1]);
      U2(P, 'uCurve', (o.curve || [1, 0])[0], (o.curve || [1, 0])[1]);
      U1(P, 'uRollE', o.rollE === undefined ? 2 : o.rollE); U1(P, 'uR0', o.r0 || 0.1);
      U1(P, 'uMirror', o.mirror ? 1 : 0); U1(P, 'uWaterY', o.waterY || 0);
      U3(P, 'uLamp', o.lamp || [0, 3, 3]);
      U1(P, 'uFlash', o.flash || 0); U1(P, 'uHover', o.hover || 0);
      U1(P, 'uDim', o.dim === undefined ? 1 : o.dim); U1(P, 'uAlpha', o.alpha === undefined ? 1 : o.alpha);
      U4(P, 'uShape', o.shape || [0, 0, 0, 0]);
      U2(P, 'uPar', (o.par || [0, 0])[0], (o.par || [0, 0])[1]);
      U4(P, 'uHLp', o.hlp || [0, 0, 0, 0]); U4(P, 'uHLa', o.hla || [0, 0, 0, 0]);
      var hl = [];
      for (var i = 0; i < 4; i++) hl.push.apply(hl, BALFOUR_HL[i]);
      gl.uniform4fv(P.u('uHL[0]'), new Float32Array(hl));
      bindTex(P, o.tex);
    }
    function litCommon(model, o) {
      var P = P_LIT;
      gl.useProgram(P.prog);
      UM(P, 'uVP', F.cam.vp); UM(P, 'uModel', model);
      U1(P, 'uTime', F.t); U1(P, 'uAnim', o.anim ? 1 : 0); U1(P, 'uBreak', o.brk || 0);
      U1(P, 'uMirror', o.mirror ? 1 : 0); U1(P, 'uWaterY', o.waterY || 0);
      U3(P, 'uCam', F.cam.eye); U3(P, 'uLight', o.light || [2, 3, 4]);
      U3(P, 'uTint', o.tint || [1, 0.76, 0.36]);
      U1(P, 'uCrack', o.crack || 0); U1(P, 'uCrackR', o.crackR || 0); U1(P, 'uMolten', o.molten || 0);
      U1(P, 'uEmit', o.emit || 0); U1(P, 'uAlpha', o.alpha === undefined ? 1 : o.alpha);
    }
    function drawPts(m, mode, o) {
      var P = P_PTS; o = o || {};
      gl.useProgram(P.prog);
      UM(P, 'uVP', F.cam.vp); U1(P, 'uMode', mode); U1(P, 'uTime', F.t); U1(P, 'uEnter', F.e);
      U1(P, 'uPx', F.pxScale); U1(P, 'uMaxPt', Math.min(maxPt, 96 * F.dpr));
      U1(P, 'uLayer', o.layer || 0); U1(P, 'uK', o.k === undefined ? 1 : o.k);
      draw(P, m, gl.POINTS);
    }
    // ribbons: list of {a, b, w, col:[r,g,b,a], right?} (kind 0) or sprites {c, s, col} (kind 1)
    function drawRibbons(list, kind, vp) {
      if (!list.length) return;
      var arr = new Float32Array(list.length * 6 * 9), o = 0;
      var R = F.cam.right, Uv = F.cam.up;
      function vtx(p, u, v, c) { arr[o++] = p[0]; arr[o++] = p[1]; arr[o++] = p[2]; arr[o++] = u; arr[o++] = v; arr[o++] = c[0]; arr[o++] = c[1]; arr[o++] = c[2]; arr[o++] = c[3]; }
      list.forEach(function (r) {
        var p0, p1, p2, p3;
        if (kind === 0) {
          var dir = v3norm(v3sub(r.b, r.a));
          var side = v3norm(v3cross(dir, v3sub(F.cam.eye, r.a)));
          var h = v3mul(side, r.w / 2);
          p0 = v3sub(r.a, h); p1 = v3add(r.a, h); p2 = v3sub(r.b, h); p3 = v3add(r.b, h);
        } else {
          var hr = v3mul(R, r.s / 2), hu = v3mul(Uv, r.s / 2);
          p0 = v3sub(v3sub(r.c, hr), hu); p1 = v3sub(v3add(r.c, hr), hu); p2 = v3add(v3sub(r.c, hr), hu); p3 = v3add(v3add(r.c, hr), hu);
        }
        vtx(p0, 0, 0, r.col); vtx(p1, 1, 0, r.col); vtx(p2, 0, 1, r.col);
        vtx(p2, 0, 1, r.col); vtx(p1, 1, 0, r.col); vtx(p3, 1, 1, r.col);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, ribBuf);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      var P = P_RIB;
      gl.useProgram(P.prog);
      UM(P, 'uVP', vp || F.cam.vp); U1(P, 'uKind', kind);
      draw(P, { buf: ribBuf, count: list.length * 6, layout: L_RIB, stride: 9 });
    }

    function postPass() {
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      blendMul();
      drawBG(30);
    }

    /* ============================================ Slide 7 · Balfour 1917 */
    function slideBalfour() {
      var t = F.t, e = F.e, st = F.st;
      var fov = 0.62, cx = heroX(), cy = 0.5;
      var PW = 1.52, PH = 2.0;
      var d = fitDist(PW * 0.55, PH * 0.5, fov, cx, 0.88);
      var mx = clamp(st.mouseX || 0, -1, 1), my = clamp(st.mouseY || 0, -1, 1);
      setupCamera({ fov: fov, eye: [mx * 0.10, -my * 0.06, d], target: [0, 0, 0], cx: cx, cy: cy });

      drawBG(7);

      var k = easeInOut(e / 1.4);
      var rollE = mix(0.07, 1.02, k);
      var model = mchain(
        mtrans(0, mix(0.10, 0, k), mix(-0.5, 0, easeOut(e / 1.1))),
        mrotY(-0.20 + Math.sin(t * 0.13) * 0.02),
        mrotX(mix(0.30, 0.05, k) + Math.sin(t * 0.17) * 0.01),
        mrotZ(mix(-0.05, 0.012, k))
      );
      var seg = function (a, b) { return sat((e - a) / (b - a)); };
      var hlp = [seg(1.2, 1.83), seg(1.83, 2.2), seg(2.4, 2.88), seg(2.88, 3.6)];
      var p1 = e > 2.2 ? 0.86 + 0.14 * Math.sin((e - 2.2) * 2.3) : 1;
      var p2 = e > 3.6 ? 0.86 + 0.14 * Math.sin((e - 3.6) * 2.3 + 1.6) : 1;
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.disable(gl.BLEND);
      sheetCommon(0, model, {
        tex: 5, size: [PW, PH, 0], rollE: rollE, r0: 0.085,
        lamp: [1.9, 2.5, 2.6], hlp: hlp, hla: [p1, p1, p2, p2],
        alpha: 1, dim: 1
      });
      draw(P_SHEET, gridPaper);

      gl.depthMask(false); blendAdd();
      drawPts(ptsDust7, 7);
    }

    /* ======================================= Slide 8 · Caliphate 1924 */
    function slideCaliphate() {
      var t = F.t, e = F.e, st = F.st;
      var fov = 0.62, cx = heroX(), cy = 0.5;
      var PH = 1.96, PW = PH * aspectOf(6);
      var d = fitDist(PW * 0.62 + 0.25, PH * 0.5 + 0.06, fov, cx, 0.86);
      var mx = clamp(st.mouseX || 0, -1, 1), my = clamp(st.mouseY || 0, -1, 1);
      setupCamera({ fov: fov, eye: [mx * 0.12, -my * 0.08, d], target: [0, 0, 0], cx: cx, cy: cy });

      var lines = ease((e - 1.9) / 2.2);
      drawBG(8, { k: lines });

      var brk = easeOut((e - 0.8) / 2.4);
      var crack = e < 0.3 ? 0 : ease((e - 0.3) / 0.12) * (1 - ease((e - 0.62) / 0.5));
      var crackR = mix(0, 2.2, sat((e - 0.3) / 0.38));
      var molten = 0.45 * Math.exp(-Math.max(e - 0.8, 0) * 1.3) * (e > 0.6 ? 1 : 0);
      var medModel = mchain(mtrans(0, 0, -0.45), mrotZ(t * 0.025 + 0.13), mrotY(Math.sin(t * 0.21) * 0.05));
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      litCommon(medModel, { anim: true, brk: brk, light: [2.2, 2.6, 3.5], crack: crack, crackR: crackR, molten: molten });
      draw(P_LIT, medallion);

      gl.depthMask(false); blendAdd();
      var fl = Math.max(crack, 0) * 0.8 + 0.25 * Math.exp(-Math.max(e - 0.75, 0) * 2.5) * (e > 0.6 ? 1 : 0);
      var spr = [{ c: [0, 0, -0.4], s: 3.6, col: [1, 0.75, 0.40, 0.18 + fl * 0.6] }];
      drawRibbons(spr, 1);
      drawPts(ptsDust8, 8);

      // glass plate
      var ent = easeOut(e / 0.9);
      var model = mchain(
        mtrans(0, 0, mix(-0.35, 0, ent)),
        mrotY(-0.14 + Math.sin(t * 0.25) * 0.05 + (st.mouseX || 0) * 0.06),
        mrotX(0.03 * Math.sin(t * 0.2) - (st.mouseY || 0) * 0.04)
      );
      gl.depthMask(false); blendAlpha();
      sheetCommon(1, model, { tex: 6, size: [PW, PH, 0.05], shape: [0.035, 0, 0, 0], alpha: ent, dim: mix(0.6, 1, ent) });
      draw(P_SHEET, slab);
    }

    /* ============================================== Slide 9 · 1948 */
    function slide1948() {
      var t = F.t, e = F.e, st = F.st;
      var fov = 0.62, cx = heroX(), cy = 0.45;
      var PW = 2.7, PH = PW / aspectOf(7);
      var d = fitDist(PW * 0.5, PH * 0.5, fov, cx, 0.72);
      var mx = clamp(st.mouseX || 0, -1, 1), my = clamp(st.mouseY || 0, -1, 1);
      setupCamera({ fov: fov, eye: [mx * 0.15, 0.10 - my * 0.06, d], target: [0, 0, 0], cx: cx, cy: cy });

      var flash = e < 0.05 ? e / 0.05 : Math.exp(-(e - 0.05) * 6.5);
      if (e < 0) flash = 0;
      drawBG(9, { flash: flash });

      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); blendAdd();
      var emK = ease(e / 1.5);
      drawPts(ptsEmbers, 9, { layer: 1, k: emK });

      var model = mchain(mrotY(-0.16 + Math.sin(t * 0.11) * 0.03 + mx * 0.05), mrotX(0.03));
      blendAlpha();
      var par = [0.004 * Math.sin(t * 0.23) + mx * 0.006, 0.002 * Math.sin(t * 0.17) - my * 0.004];
      sheetCommon(2, model, { tex: 7, size: [PW, PH, 0], curve: [2.3, 0], flash: flash, par: par, dim: ease(e / 0.15) });
      draw(P_SHEET, gridCurve);

      blendAdd();
      if (flash > 0.005) drawRibbons([{ c: [0, 0, 0.2], s: 6.5, col: [0.85, 0.92, 1.0, flash * 0.55] }], 1);
      drawPts(ptsEmbers, 9, { layer: 0, k: emK });
    }

    /* ======================================== Slide 10 · Vatican II */
    function slideVatican() {
      var t = F.t, e = F.e, st = F.st;
      var fov = 0.80, cx = heroX(), cy = 0.5;
      var AW = 6.6, AH = AW / aspectOf(8);
      var d = fitDist(2.2, 1.85, fov, cx, 0.95, F.safe - 0.06);
      var mx = clamp(st.mouseX || 0, -1, 1), my = clamp(st.mouseY || 0, -1, 1);
      var drift = Math.sin(t * 0.07) * 0.04;
      setupCamera({ fov: fov, eye: [mx * 0.15 + drift, 0.05 - my * 0.08, d], target: [drift * 0.5, 0.05, 0], cx: cx, cy: cy });

      drawBG(10);
      var ent = ease(e / 1.6);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); blendAlpha();
      var model = mchain(mtrans(0, 0.05, 0), mrotY(Math.sin(t * 0.05) * 0.02));
      sheetCommon(3, model, { tex: 8, size: [AW, AH, 0.9], curve: [3.0, 0.32], dim: mix(0.25, 0.80, ent) });
      draw(P_SHEET, gridCurve);

      // three golden rings of Nostra aetate
      var j = easeInOut(e / 2.8);
      var G = [0.05, 0.30, Math.min(1.6, d * 0.45)];
      var groupRot = t * 0.06;
      var breath = 1 + 0.025 * Math.sin(t * 0.9);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); blendAlpha();
      var glows = [];
      for (var k = 0; k < 3; k++) {
        var ang = Math.PI / 2 + k * TAU / 3 + groupRot;
        var sep = mix(1.25, 0.25, j) * breath;
        var dir = [Math.cos(ang), Math.sin(ang), 0];
        var pos = v3add(G, [dir[0] * sep, dir[1] * sep, mix(-0.3 * (k - 1), 0, j)]);
        var tilt = mix(0.9, 0.55, j) * (k % 2 ? 1 : -1);
        var m = mchain(mtrans(pos[0], pos[1], pos[2]), mrotAxis(dir, tilt + 0.05 * Math.sin(t * 0.5 + k)),
          mrotZ(t * 0.2 * (k - 1)), mscale(mix(0.8, 1, j) * breath));
        litCommon(m, { tint: [1, 0.72, 0.30], emit: 0.40 + 0.20 * j, light: [1.5, 3, 4], alpha: sat(e / 0.8) });
        draw(P_LIT, ringFaith);
        glows.push({ c: pos, s: 1.5, col: [1, 0.72, 0.35, 0.12 * sat(e / 0.8)] });
      }
      glows.push({ c: G, s: 2.6, col: [1, 0.78, 0.42, 0.20 * j * (0.85 + 0.15 * Math.sin(t * 0.9))] });
      gl.depthMask(false); blendAdd();
      drawRibbons(glows, 1);

      gl.disable(gl.DEPTH_TEST);
      drawBG(20, { k: ease(e / 1.8) });
      drawPts(ptsMotes, 10, { k: ease(e / 1.2) });
    }

    /* ===================================== Slide 11 · Astrolabe finale */
    var WATER_Y = -1.75;
    function artifactLayout(t, e, st, cam) {
      var tilt = 0.30 + clamp(st.orbitY || 0, -0.6, 0.6) * 0.6;
      var spin = t * 0.07 + (st.orbitX || 0);
      var orbitM = mchain(mrotX(tilt), mrotZ(0.06));
      var list = [];
      for (var i = 0; i < 9; i++) {
        var ei = easeOut((e - 0.25 - i * 0.12) / 1.3);
        var a = i * TAU / 9 + spin + (1 - ei) * 0.8;
        var r = mix(0.9, 1, ei);
        var lp = [Math.cos(a) * 2.0 * r, 0.10 * Math.sin(a * 2 + t * 0.3), Math.sin(a) * 1.30 * r];
        var wp = xform(orbitM, lp);
        var pos = [wp[0], wp[1] + mix(-0.9, 0, ei) + 0.05 * Math.sin(t * 0.6 + i), wp[2]];
        var asp = aspectOf(i), md = 1.02, w, h;
        if (asp >= 1) { w = md; h = md / asp; } else { h = md; w = md * asp; }
        var hv = hover[i];
        var Fv = v3norm(v3sub(cam.eye, pos));
        pos = v3add(pos, v3mul(Fv, 0.5 * hv));
        var Rv = v3norm(v3cross([0, 1, 0], Fv)), Uv = v3cross(Fv, Rv);
        var roll = 0.05 * Math.sin(i * 2.3 + t * 0.2);
        var sc = (1 + 0.18 * hv) * mix(0.6, 1, ei);
        var model = mchain(mbasis(Rv, Uv, Fv, pos), mrotZ(roll), mscale(sc));
        list.push({ i: i, pos: pos, w: w, h: h, sc: sc, model: model, ei: ei, R: Rv, U: Uv, F: Fv, hv: hv });
      }
      return list;
    }
    function slideAstrolabe() {
      var t = F.t, e = F.e, st = F.st;
      var dt = lastT === null ? 1 / 60 : clamp(t - lastT, 0, 0.1);
      var hid = st.hoveredArtifact | 0;
      for (var i = 0; i < 9; i++) {
        var target = hid === i + 1 ? 1 : 0;
        hover[i] += (target - hover[i]) * (1 - Math.exp(-dt * 9));
      }
      var anyHover = Math.max.apply(null, hover);

      var fov = 0.70, cx = 0.68, cy = 0.47;
      var d = fitDist(2.55, 2.0, fov, cx, 0.92, 0.40);
      var target = [0, -0.15, 0];
      var eye = [0, 0.95, d];
      var cam = setupCamera({ fov: fov, eye: eye, target: target, cx: cx, cy: cy, far: 120 });
      var inv = minvert(cam.vp);
      var mfar = xform(inv, [2 * 0.885 - 1, 1 - 2 * 0.15, 1]);
      var moon = v3norm(v3sub([mfar[0] / mfar[3], mfar[1] / mfar[3], mfar[2] / mfar[3]], eye));
      drawBG(11, { invVP: inv, waterY: WATER_Y, moon: moon, gold: [0, 0, 0] });

      var ringK = easeOut(e / 1.8);
      var ringAm = mchain(mrotX(Math.PI / 2 - 0.30 - clamp(st.orbitY || 0, -0.6, 0.6) * 0.6), mrotZ(t * 0.05 + (st.orbitX || 0) * 0.5), mscale(mix(0.7, 1, ringK)));
      var ringBm = mchain(mrotY(0.5 + (st.orbitX || 0) * 0.3), mrotX(0.62), mrotZ(-t * 0.07), mscale(mix(0.7, 1, ringK)));
      var ringCm = mchain(mrotY(t * 0.3), mscale(mix(0.4, 1, ringK)));
      var arts = artifactLayout(t, e, st, cam);

      function ribbonsFor(list, mirror) {
        var fil = [], spr = [];
        list.forEach(function (a) {
          var bottom = v3sub(a.pos, v3mul(a.U, a.h / 2 * a.sc));
          var al = a.ei * (anyHover > 0.01 ? mix(0.55, 1.4, a.hv) : 1);
          fil.push({ a: [bottom[0], WATER_Y, bottom[2]], b: bottom, w: 0.022 + 0.03 * a.hv, col: [1, 0.76, 0.38, 0.55 * al] });
          if (a.hv > 0.01) { var bp = v3sub(a.pos, v3mul(a.F, 0.12)); fil.push({ a: [bp[0], WATER_Y, bp[2]], b: [bp[0], 4.5, bp[2]], w: 0.24, col: [1, 0.80, 0.45, 0.30 * a.hv] }); }
          spr.push({ c: v3sub(a.pos, v3mul(a.F, 0.04)), s: Math.max(a.w, a.h) * a.sc * (1.55 + 0.45 * a.hv), col: [1, 0.76, 0.38, (0.14 + 0.75 * a.hv) * a.ei] });
        });
        spr.push({ c: [0, 0, 0], s: 1.9, col: [1, 0.8, 0.45, 0.5 * ringK] });
        if (mirror) {
          var M = mmirrorY(WATER_Y);
          fil = fil.map(function (r) { return { a: xform(M, r.a).slice(0, 3), b: xform(M, r.b).slice(0, 3), w: r.w, col: [r.col[0] * 0.4, r.col[1] * 0.42, r.col[2] * 0.5, r.col[3] * 0.6] }; });
          spr = spr.map(function (r) { return { c: xform(M, r.c).slice(0, 3), s: r.s, col: [r.col[0] * 0.4, r.col[1] * 0.42, r.col[2] * 0.5, r.col[3] * 0.5] }; });
        }
        return { fil: fil, spr: spr };
      }
      // back-to-front for blending
      function sortBF(list) {
        return list.slice().sort(function (a, b) {
          var da = v3dot(v3sub(a.pos, cam.eye), v3sub(a.pos, cam.eye)), db = v3dot(v3sub(b.pos, cam.eye), v3sub(b.pos, cam.eye));
          return db - da;
        });
      }
      var sorted = sortBF(arts);
      var MIR = mmirrorY(WATER_Y);
      var ringTint = [1, 0.74, 0.33];

      /* ---- reflection pass (mirrored geometry, rippled + dimmed) ---- */
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      [[ringAm, 0.9], [ringBm, 0.9], [ringCm, 1.4]].forEach(function (rm) {
        litCommon(mmul(MIR, rm[0]), { tint: ringTint, emit: 0.25 * rm[1], light: [2, 4, 5], mirror: true, waterY: WATER_Y, alpha: 1 });
        draw(P_LIT, rm[0] === ringCm ? ringC : rm[0] === ringAm ? ringA : ringB);
      });
      blendAlpha();
      sorted.forEach(function (a) {
        sheetCommon(4, mmul(MIR, a.model), {
          tex: a.i, size: [a.w, a.h, 0.02], shape: [a.i * 0.37, 0.05 + 0.05 * ((a.i * 7) % 3), a.i % 2, (a.i >> 1) % 2],
          mirror: true, waterY: WATER_Y, alpha: a.ei, dim: 0.9, hover: a.hv
        });
        draw(P_SHEET, gridQuad);
      });
      gl.depthMask(false); blendAdd();
      var rr = ribbonsFor(arts, true);
      drawRibbons(rr.fil, 0); drawRibbons(rr.spr, 1);

      /* ---- real scene ---- */
      gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);
      var rAlpha = ringK;
      if (rAlpha < 0.999) blendAlpha();
      litCommon(ringAm, { tint: ringTint, emit: 0.30, light: [2, 4, 5], alpha: rAlpha }); draw(P_LIT, ringA);
      litCommon(ringBm, { tint: ringTint, emit: 0.30, light: [2, 4, 5], alpha: rAlpha }); draw(P_LIT, ringB);
      litCommon(ringCm, { tint: ringTint, emit: 0.7, light: [2, 4, 5], alpha: rAlpha }); draw(P_LIT, ringC);

      blendAlpha();
      var hits = [];
      sorted.forEach(function (a) {
        var dim = anyHover > 0.01 ? mix(0.72, 0.98, a.hv) + (1 - anyHover) * 0.28 : 1;
        sheetCommon(4, a.model, {
          tex: a.i, size: [a.w, a.h, 0.02], shape: [a.i * 0.37, 0.05 + 0.05 * ((a.i * 7) % 3), a.i % 2, (a.i >> 1) % 2],
          alpha: a.ei, dim: dim, hover: a.hv
        });
        draw(P_SHEET, gridQuad);
      });
      // hit-test cache: projected corners of each artifact quad
      arts.forEach(function (a) {
        var pts = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(function (c) {
          var w = xform(a.model, [c[0] * a.w, c[1] * a.h, 0]);
          var cl = xform(cam.vp, w);
          return [(cl[0] / cl[3] + 1) / 2, (1 - cl[1] / cl[3]) / 2];
        });
        var cc = xform(cam.vp, a.pos);
        if (a.ei > 0.2) hits.push({ id: a.i + 1, pts: pts, depth: cc[3] });
      });
      hits.sort(function (x, y) { return x.depth - y.depth; });
      hitCache = hits;

      gl.depthMask(false); blendAdd();
      rr = ribbonsFor(arts, false);
      drawRibbons(rr.fil, 0); drawRibbons(rr.spr, 1);
      drawPts(ptsSparks, 11, { k: ringK });
    }

    /* ======================================================= render */
    function render(slideIndex, t, enterT, state) {
      if (disposed) return;
      state = state || {};
      F.W = gl.drawingBufferWidth; F.H = gl.drawingBufferHeight; F.asp = F.W / Math.max(F.H, 1);
      F.t = t || 0; F.e = enterT === undefined ? 10 : enterT; F.st = state;
      F.dpr = state.dpr || 1;
      F.safe = state.safeLeft === undefined ? 0.44 : state.safeLeft;
      F.alpha = state.alpha === undefined ? 1 : state.alpha;
      F.cam = null;

      // ---- reset state
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, F.W, F.H);
      gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
      gl.colorMask(true, true, true, true); gl.depthMask(true);
      gl.clearColor(0, 0, 0, 1); gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.colorMask(true, true, true, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      for (var i = 0; i < 8; i++) gl.disableVertexAttribArray(i);
      enabled = [];

      switch (slideIndex) {
        case 6: slideBalfour(); break;
        case 7: slideCaliphate(); break;
        case 8: slide1948(); break;
        case 9: slideVatican(); break;
        case 10: slideAstrolabe(); break;
        default: break;
      }
      if (F.cam) postPass();
      lastT = F.t;

      // ---- restore defaults
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.ONE, gl.ZERO);
      gl.colorMask(true, true, true, true); gl.depthMask(true);
      for (var k = 0; k < enabled.length; k++) gl.disableVertexAttribArray(enabled[k]);
      enabled = [];
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.useProgram(null);
    }

    function pointInQuad(px, py, q) {
      var sign = 0;
      for (var i = 0; i < 4; i++) {
        var a = q[i], b = q[(i + 1) % 4];
        var c = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
        if (Math.abs(c) < 1e-12) continue;
        var s = c > 0 ? 1 : -1;
        if (sign === 0) sign = s; else if (s !== sign) return false;
      }
      return true;
    }
    function hitTest(slideIndex, nx, ny) {
      if (slideIndex !== 10 || !hitCache) return -1;
      for (var i = 0; i < hitCache.length; i++) {
        var h = hitCache[i];
        var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
        h.pts.forEach(function (p) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); });
        if (nx < minx || nx > maxx || ny < miny || ny > maxy) continue;
        if (pointInQuad(nx, ny, h.pts)) return h.id;
      }
      return -1;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      buffers.forEach(function (b) { gl.deleteBuffer(b); });
      programs.forEach(function (p) { gl.deleteProgram(p); });
      buffers = []; programs = []; hitCache = null;
    }

    return { render: render, hitTest: hitTest, dispose: dispose,
      // exposed for the host/verification: measured Balfour highlight UV rects [u0, v0, u1, v1]
      balfourHighlights: BALFOUR_HL.map(function (r) { return r.slice(); }),
      _debugHits: function () { return hitCache; } };
  }

  window.HOC_LIVING_MODERN = { create: create };
})();
