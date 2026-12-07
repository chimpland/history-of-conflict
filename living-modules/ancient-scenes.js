/*!
 * ancient-scenes.js — "A History of Conflict: Living History" · Module 1 (Ancient Era)
 * Plain WebGL1, zero libraries, zero network.
 *
 *   window.HOC_LIVING_ANCIENT.create(gl, assets, shared) -> {
 *     render(slideIndex 0..2, t, enterT, state),
 *     hitTest(slideIndex, normX, normY) -> -1,
 *     dispose(),
 *     errors: string[]
 *   }
 *
 *   slide 0 · 66 CE      — Judean limestone horizon, 9 rising travertine monoliths, golden meridian ribbon
 *   slide 1 · 70 CE      — Arch of Titus relief as a displaced, fractured marble slab (80x104 mesh),
 *                          36 Temple ashlars/voussoirs bursting apart, orbiting torchlight, 180 embers + ash
 *   slide 2 · 132-135 CE — the 4 real Bar Kokhba coins cropped to circular bronze faces + normal maps,
 *                          6 thick beveled 3D coins burst from a forge strike with 150 sparks
 *
 * render() owns the full drawing buffer: it clears colour+depth, draws, and applies the
 * left-side typography darkening, vignette and state.alpha fade (fade-to-black) itself.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  /* ================================================================== */
  /* Math                                                               */
  /* ================================================================== */
  var PI = Math.PI, TAU = PI * 2;
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function sat(x) { return clamp(x, 0, 1); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sstep(a, b, x) { var t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function easeOutCubic(x) { x = sat(x); return 1 - Math.pow(1 - x, 3); }
  function easeInOutCubic(x) { x = sat(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function easeOutBack(x) { x = sat(x); var c1 = 1.25, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }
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
  function v3add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function v3scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function v3norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

  function m4persp(fovy, asp, n, f) {
    var o = new Float32Array(16), t = 1 / Math.tan(fovy / 2);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function m4lookAt(e, c, u) {
    var zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz) || 1;
    zx /= l; zy /= l; zz /= l;
    var xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    var o = new Float32Array(16);
    o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
    o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
    o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
    o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
    o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
    o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
    o[15] = 1;
    return o;
  }
  function m4mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function m4inv(m) {
    var inv = new Float32Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    var det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    det = det ? 1 / det : 0;
    for (var i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  }
  function m4project(m, p) {
    var x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    var y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    var w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [x / w * 0.5 + 0.5, y / w * 0.5 + 0.5, w];
  }
  /* mat3, column-major */
  function m3id() { return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); }
  function m3rotX(a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, c, s, 0, -s, c]); }
  function m3rotY(a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 1, 0, s, 0, c]); }
  function m3rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, -s, c, 0, 0, 0, 1]); }
  function m3axis(ax, a) {
    var n = v3norm(ax), x = n[0], y = n[1], z = n[2], c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    return new Float32Array([
      t * x * x + c, t * x * y + s * z, t * x * z - s * y,
      t * x * y - s * z, t * y * y + c, t * y * z + s * x,
      t * x * z + s * y, t * y * z - s * x, t * z * z + c
    ]);
  }
  function m3mul(a, b) {
    var o = new Float32Array(9);
    for (var c = 0; c < 3; c++) for (var r = 0; r < 3; r++) {
      o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
    }
    return o;
  }
  function m3vec(m, v) {
    return [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
  }
  function pathX(z) { return 1.45 + 0.38 * Math.sin(z * 0.19 + 0.6); }

  /* ================================================================== */
  /* GLSL                                                               */
  /* ================================================================== */
  var HDR_V = 'precision highp float;\n';
  var HDR_F = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  var NOISE = [
    'float h12(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}',
    'float h13(vec3 p3){p3=fract(p3*.1031);p3+=dot(p3,p3.zyx+31.32);return fract((p3.x+p3.y)*p3.z);}',
    'float vn2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h12(i),h12(i+vec2(1.,0.)),f.x),mix(h12(i+vec2(0.,1.)),h12(i+vec2(1.,1.)),f.x),f.y);}',
    'float vn3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
    ' return mix(mix(mix(h13(i),h13(i+vec3(1.,0.,0.)),f.x),mix(h13(i+vec3(0.,1.,0.)),h13(i+vec3(1.,1.,0.)),f.x),f.y),',
    '            mix(mix(h13(i+vec3(0.,0.,1.)),h13(i+vec3(1.,0.,1.)),f.x),mix(h13(i+vec3(0.,1.,1.)),h13(i+vec3(1.,1.,1.)),f.x),f.y),f.z);}',
    'float fbm2(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*vn2(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s/.97;}',
    'float fbm3(vec3 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn3(p);p=p*2.02+vec3(1.7,9.2,4.1);a*=.5;}return s/.94;}',
    'vec3 tonemap(vec3 x){x=max(x,0.);return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}',
    'float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}'
  ].join('\n') + '\n';

  var FS_VS = HDR_V + 'attribute vec2 aP;varying vec2 vUv;void main(){vUv=aP*.5+.5;gl_Position=vec4(aP,0.,1.);}';

  /* ---------- slide 0: sky with terraced hills ---------- */
  var SKY_FS = HDR_F + NOISE + [
    'uniform mat4 uInvVP;uniform vec3 uSun;uniform float uTime;varying vec2 vUv;',
    'void main(){',
    ' vec2 ndc=vUv*2.-1.;',
    ' vec4 a=uInvVP*vec4(ndc,-1.,1.);vec4 b=uInvVP*vec4(ndc,1.,1.);',
    ' vec3 d=normalize(b.xyz/b.w-a.xyz/a.w);',
    ' float e=d.y;float az=atan(d.x,-d.z);float saz=atan(uSun.x,-uSun.z);',
    ' float daz=az-saz;float azw=exp(-daz*daz*1.1);',
    ' float sunAmt=max(dot(d,uSun),0.);',
    ' vec3 zen=vec3(.045,.028,.02),mid=vec3(.30,.155,.07),hor=vec3(.92,.54,.22);',
    ' vec3 col=mix(mid,zen,smoothstep(0.,.42,e));',
    ' col=mix(col,hor,exp(-max(e,0.)*8.)*(.28+.72*azw));',
    ' col+=vec3(1.,.62,.28)*pow(sunAmt,6.)*.5+vec3(1.,.86,.6)*pow(sunAmt,180.)*2.5;',
    ' float cl=fbm2(vec2(az*2.4+uTime*.004,e*15.));',
    ' col+=vec3(.6,.32,.12)*smoothstep(.52,.84,cl)*smoothstep(.0,.07,e)*exp(-e*3.5)*(.25+azw);',
    ' for(int i=0;i<3;i++){',
    '  float fi=float(i);',
    '  float f=fbm2(vec2(az*(2.6+fi*1.8)+fi*5.3,fi*2.1));',
    '  f=smoothstep(.25,.85,f);',
    '  float ridge=.003+(.085-fi*.024)*f;',
    '  float q=ridge*150.;ridge=(floor(q)+smoothstep(.0,.35,fract(q)))/150.;',
    '  float m=smoothstep(ridge+.0016,ridge-.0016,e);',
    '  vec3 hc=mix(hor*vec3(.78,.6,.46),vec3(.12,.07,.045),fi*.42);',
    '  hc=mix(hc,hor*.95,(.55-fi*.17)*azw);',
    '  float lip=exp(-pow((e-ridge+.002)/.0018,2.))*(1.-fi*.3);',
    '  col=mix(col,hc+hor*lip*.35*azw,m);',
    ' }',
    ' col=mix(col,mix(vec3(.24,.13,.065),hor*.85,azw*.55),smoothstep(.03,-.02,e)*.55);',
    ' gl_FragColor=vec4(tonemap(col*1.05),1.);',
    '}'
  ].join('\n');

  /* ---------- volumetric diagonal beams (screen-space) ---------- */
  var BEAM_FS = HDR_F + NOISE + [
    'uniform vec2 uSrc;uniform float uAsp,uTime,uI,uSafe;uniform vec3 uC;varying vec2 vUv;',
    'void main(){',
    ' vec2 d=(vUv-uSrc)*vec2(uAsp,1.);float r=length(d);float ang=atan(d.y,d.x);',
    ' float b=vn2(vec2(ang*26.+uTime*.05,1.3))*.62+vn2(vec2(ang*63.-uTime*.08,7.1))*.38;',
    ' b=smoothstep(.48,.95,b);',
    ' float drift=.7+.3*vn2(vec2(r*2.-uTime*.15,ang*9.));',
    ' float fall=exp(-r*.75)*smoothstep(.02,.3,r);',
    ' float left=smoothstep(uSafe*.45,uSafe+.22,vUv.x);',
    ' vec3 col=uC*(b*drift*fall*left*uI+exp(-r*2.4)*.28*uI);',
    ' gl_FragColor=vec4(col,1.);',
    '}'
  ].join('\n');

  /* ---------- shared stone (boxes): monoliths, terraces, temple ashlars ---------- */
  var STONE_VS = HDR_V + [
    'attribute vec3 aPos;attribute vec3 aNor;',
    'uniform mat4 uVP;uniform mat3 uRot;uniform vec3 uTrans;uniform vec3 uScale;uniform float uTaper;',
    'varying vec3 vWP;varying vec3 vOP;varying vec3 vON;varying vec3 vN;',
    'void main(){',
    ' vec3 p=aPos;float tp=1.+uTaper*p.y*2.;',
    ' vec3 op=vec3(p.x*tp,p.y,p.z)*uScale;',
    ' vOP=op;vON=aNor;',
    ' vec3 wp=uTrans+uRot*op;vWP=wp;vN=uRot*aNor;',
    ' gl_Position=uVP*vec4(wp,1.);',
    '}'
  ].join('\n');

  var SCENE_COMMON = [
    'uniform vec3 uCam,uSunL,uSunC,uAmbTop,uAmbBot,uPtPos,uPtC,uRimC,uFogC,uFogSunC;',
    'uniform float uPtK,uFogD,uMist,uTime,uRibbon,uHead1,uHead2;',
    'float pathX(float z){return 1.45+.38*sin(z*.19+.6);}',
    'float pulseAt(float z){return exp(-pow((z-uHead1)/3.,2.))*1.6+exp(-pow((z-uHead2)/2.6,2.))*.8;}',
    'vec3 fogIt(vec3 col,vec3 p){',
    ' if(uFogD<=0.)return col;',
    ' vec3 d=p-uCam;float dist=length(d);vec3 vd=d/dist;',
    ' float s=pow(max(dot(vd,uSunL),0.),2.);',
    ' vec3 fc=mix(uFogC,uFogSunC,clamp(s*.85+.25*smoothstep(-.2,.1,vd.y),0.,1.));',
    ' float f=1.-exp(-dist*uFogD);',
    ' float mist=uMist*exp(-max(p.y+.15,0.)*1.5)*(.5+.5*fbm2(p.xz*.22+vec2(uTime*.05,-uTime*.02)));',
    ' mist+=uMist*.45*smoothstep(-.5,-5.,p.y);',
    ' return mix(col,fc,clamp(f+mist,0.,1.));',
    '}'
  ].join('\n') + '\n';

  var STONE_FS = HDR_F + NOISE + SCENE_COMMON + [
    'uniform mat3 uRot;uniform vec3 uScale,uTint,uTrans;uniform float uTaper,uSeed,uSoot,uBevel,uHot,uGlyph,uRiseGlow,uMargin;',
    'varying vec3 vWP;varying vec3 vOP;varying vec3 vON;varying vec3 vN;',
    'void main(){',
    ' vec3 hs=.5*uScale;hs.x*=1.+uTaper*(vOP.y/uScale.y)*2.;',
    ' vec3 ap=abs(vOP);vec3 dE=hs-ap;vec3 an=abs(vON);',
    ' float bw=uBevel*(.65+.7*vn3(vOP*7.+uSeed));',
    ' vec3 nb=vON;float edge=1e3;vec3 ed=vec3(0.);',
    ' if(an.x<.5){nb.x+=sign(vOP.x)*(1.-smoothstep(0.,bw,dE.x))*1.3;if(dE.x<edge){edge=dE.x;ed=vec3(sign(vOP.x),0.,0.);}}',
    ' if(an.y<.5){nb.y+=sign(vOP.y)*(1.-smoothstep(0.,bw,dE.y))*1.3;if(dE.y<edge){edge=dE.y;ed=vec3(0.,sign(vOP.y),0.);}}',
    ' if(an.z<.5){nb.z+=sign(vOP.z)*(1.-smoothstep(0.,bw,dE.z))*1.3;if(dE.z<edge){edge=dE.z;ed=vec3(0.,0.,sign(vOP.z));}}',
    ' float marg=0.,boss=0.;',
    ' if(uMargin>0.){float mw=uMargin*(.85+.3*vn3(vOP*5.+uSeed));marg=1.-smoothstep(mw-.006,mw+.006,edge);',
    '  boss=exp(-pow((edge-mw)/.012,2.));nb+=ed*boss*1.1;}',
    ' vec3 g3=vec3(vn3(vOP*23.+uSeed),vn3(vOP*23.+uSeed+7.3),vn3(vOP*23.+uSeed+13.1))-.5;',
    ' nb+=g3*mix(.16,.06,marg);',
    ' vec3 n=normalize(uRot*nb);',
    ' float layers=fbm3(vec3(vOP.x*.8,vOP.y*5.5,vOP.z*.8)+uSeed);',
    ' float mottle=fbm3(vOP*2.6+uSeed*2.);',
    ' float pores=smoothstep(.74,.88,vn3(vec3(vOP.x*38.,vOP.y*110.,vOP.z*38.)+uSeed*1.7));',
    ' vec3 alb=uTint*(.8+.2*layers+.1*(mottle-.5));',
    ' alb*=1.-pores*.2*(1.-marg);',
    ' alb*=mix(1.-.1*smoothstep(.55,.8,vn3(vOP*48.+uSeed)),.86,marg);',
    ' alb*=mix(.72,1.,smoothstep(0.,bw*.8,edge));',
    ' alb*=1.-uSoot*smoothstep(.35,.85,fbm3(vOP*2.1+uSeed*3.))*.8;',
    ' vec3 V=normalize(uCam-vWP);',
    ' float ndl=max(dot(n,uSunL),0.);',
    ' vec3 amb=mix(uAmbBot,uAmbTop,n.y*.5+.5);',
    ' vec3 col=alb*(uSunC*ndl+amb);',
    ' vec3 H=normalize(uSunL+V);col+=uSunC*pow(max(dot(n,H),0.),36.)*.14*ndl;',
    ' vec3 Lp=uPtPos-vWP;float dp=length(Lp);Lp/=dp;float att=1./(1.+uPtK*dp*dp);',
    ' col+=alb*uPtC*max(dot(n,Lp),0.)*att;',
    ' vec3 Hp=normalize(Lp+V);col+=uPtC*att*pow(max(dot(n,Hp),0.),26.)*.2;',
    ' float fr=pow(1.-max(dot(n,V),0.),4.);col+=uRimC*fr*(.4+.6*(1.-smoothstep(0.,bw*1.4,edge)));',
    ' if(uRibbon>0.){',
    '  float dx=vWP.x-pathX(vWP.z);',
    '  float rg=exp(-dx*dx*.9)*exp(-max(vWP.y,0.)*1.3)*uRibbon*(.35+pulseAt(vWP.z));',
    '  col+=vec3(1.,.66,.28)*rg*alb*.9;',
    ' }',
    ' if(uGlyph>0.&&vON.z>.5){',
    '  float hh=hs.y;',
    '  float slit=(1.-smoothstep(.026,.042,abs(vOP.x)))*step(-hh*.62,vOP.y)*step(vOP.y,hh*.38);',
    '  float rr=length(vec2(vOP.x,vOP.y-hh*.52));',
    '  float ring=1.-smoothstep(.022,.038,abs(rr-.13));',
    '  float dot0=1.-smoothstep(.035,.05,rr);',
    '  float gl=max(slit,max(ring,dot0));',
    '  float pu=.35+pulseAt(uTrans.z)*1.4;',
    '  col=mix(col,col*.35,gl*.8);',
    '  col+=vec3(1.,.7,.3)*gl*uGlyph*pu*1.6;',
    ' }',
    ' col+=vec3(1.,.38,.08)*uHot*(1.-smoothstep(0.,bw*1.6,edge))*1.6;',
    ' col+=vec3(1.,.6,.25)*uRiseGlow*exp(-max(vOP.y+hs.y,0.)*2.5)*.35;',
    ' col=fogIt(col,vWP);',
    ' gl_FragColor=vec4(tonemap(col),1.);',
    '}'
  ].join('\n');

  /* ---------- slide 0 carved floor with meridian ribbon + analytic monolith shadows ---------- */
  var FLOOR_VS = HDR_V + 'attribute vec3 aPos;uniform mat4 uVP;varying vec3 vWP;void main(){vWP=aPos;gl_Position=uVP*vec4(aPos,1.);}';
  var FLOOR_FS = HDR_F + NOISE + SCENE_COMMON + [
    'uniform vec4 uBox[9];uniform float uTop[9];',
    'varying vec3 vWP;',
    'void main(){',
    ' vec3 p=vWP;',
    ' vec2 q=p.xz*vec2(.62,.9);float row=floor(q.y);q.x+=mod(row,2.)*.5;',
    ' vec2 cell=floor(q),f=fract(q);',
    ' vec2 jd=min(f,1.-f)/vec2(.62,.9);float j=min(jd.x,jd.y);',
    ' float groove=1.-smoothstep(.012,.05,j);',
    ' float tv=h12(cell);',
    ' vec3 alb=vec3(.80,.67,.51)*(.84+.2*tv)*(.88+.16*fbm2(p.xz*1.3));',
    ' alb*=1.-.22*smoothstep(.72,.88,vn2(p.xz*vec2(34.,58.)));',
    ' alb*=1.-.12*smoothstep(.55,.8,fbm2(p.xz*.35+tv*3.));',
    ' alb*=1.-groove*.6;',
    ' vec3 n=vec3(0.,1.,0.);',
    ' n.xz+=(vec2(vn2(p.xz*14.),vn2(p.xz*14.+9.))-.5)*.12;',
    ' n=normalize(n);',
    ' float dx=p.x-pathX(p.z);',
    ' float chan=1.-smoothstep(.12,.17,abs(dx));',
    ' alb=mix(alb,alb*.4,chan);',
    ' float sh=1.,ao=1.,ring=0.;',
    ' vec3 inv=1./uSunL;',
    ' for(int i=0;i<9;i++){',
    '  vec4 b=uBox[i];float top=uTop[i];',
    '  if(top>.01){',
    '   vec3 mn=vec3(b.x-b.z,-2.,b.y-b.w),mx=vec3(b.x+b.z,top,b.y+b.w);',
    '   vec3 t0=(mn-p)*inv,t1=(mx-p)*inv;vec3 tn3=min(t0,t1),tf3=max(t0,t1);',
    '   float tn=max(max(tn3.x,tn3.y),tn3.z),tf=min(min(tf3.x,tf3.y),tf3.z);',
    '   if(tf>max(tn,0.)){sh=min(sh,1.-smoothstep(0.,.05+.04*max(tn,0.),tf-max(tn,0.)));}',
    '   vec2 dd=abs(p.xz-b.xy)-b.zw;float sd=length(max(dd,0.))+min(max(dd.x,dd.y),0.);',
    '   ao*=mix(.42,1.,smoothstep(0.,.8,sd));',
    '   float rr=length(p.xz-b.xy);',
    '   ring+=exp(-pow((rr-1.05)/.035,2.))*(.25+1.4*exp(-pow((b.y-uHead1)/3.,2.)))*smoothstep(.01,.5,top);',
    '  }',
    ' }',
    ' vec3 V=normalize(uCam-p);',
    ' float ndl=max(dot(n,uSunL),0.);',
    ' vec3 col=alb*(uSunC*ndl*sh+uAmbTop*.9)*ao;',
    ' vec3 H=normalize(uSunL+V);col+=uSunC*pow(max(dot(n,H),0.),24.)*.07*sh;',
    ' float pul=pulseAt(p.z);',
    ' float flow=.55+.45*sin(p.z*.85+uTime*2.4);',
    ' float core=exp(-pow(dx/.065,2.));',
    ' float glow=exp(-pow(dx/.42,2.));float wide=exp(-pow(dx/1.4,2.));',
    ' float ribI=core*(1.3*flow+1.1+3.2*pul)+glow*(.35+.8*pul)+wide*(.08+.25*pul);',
    ' ribI+=core*smoothstep(.9,1.,vn2(vec2(p.z*3.-uTime*6.,.5)))*1.6;',
    ' ribI+=ring;',
    ' col+=vec3(1.,.72,.32)*ribI*uRibbon;',
    ' col=fogIt(col,p);',
    ' gl_FragColor=vec4(tonemap(col),1.);',
    '}'
  ].join('\n');

  /* ---------- particles: dust (0), embers (1), ash (2) ---------- */
  var PTS_VS = HDR_V + NOISE + [
    'attribute vec4 aS;',
    'uniform mat4 uVP;uniform float uTime,uPx,uMode,uSpeed,uFade,uSize;uniform vec3 uMin,uMax;',
    'varying float vA;varying vec3 vC;varying vec2 vR;',
    'void main(){',
    ' vec4 s=aS;vec3 p;float sz;vR=s.xy;',
    ' if(uMode<.5){',
    '  vec3 base=mix(uMin,uMax,s.xyz);',
    '  vec3 drift=vec3(uTime*.06*(.4+s.w),sin(uTime*.2+s.w*20.)*.15+uTime*.035*(s.w-.35),sin(uTime*.13+s.x*10.)*.25);',
    '  p=uMin+mod(base-uMin+drift,uMax-uMin);',
    '  float tw=.5+.5*sin(uTime*(1.+s.w*2.)+s.x*40.);',
    '  vA=(.25+.75*tw)*(.35+.65*s.w)*uFade;',
    '  vC=mix(vec3(1.,.7,.36),vec3(1.,.9,.7),s.y);',
    '  sz=mix(1.,3.4,s.w*s.w);',
    ' }else{',
    '  float ash=step(1.5,uMode);',
    '  float per=mix(5.,10.,s.x)*(1.+ash*.7)/uSpeed;',
    '  float ph=fract(uTime/per+s.y);',
    '  p=vec3(mix(uMin.x,uMax.x,s.z),mix(uMin.y,uMax.y,ph),mix(uMin.z,uMax.z,s.w));',
    '  float tt=uTime*.5+s.x*31.;',
    '  p.x+=sin(p.y*1.3+tt)*.38+sin(p.y*3.3+tt*1.9)*.12+(vn2(vec2(p.y*.8,s.x*9.+uTime*.2))-.5)*.6;',
    '  p.z+=cos(p.y*1.1+tt*.8)*.3;',
    '  float life=smoothstep(0.,.12,ph)*smoothstep(1.,.62,ph);',
    '  if(ash>.5){vA=life*.75*uFade;vC=vec3(.045,.038,.034)+s.x*.025;sz=mix(3.,7.5,s.w);}',
    '  else{float fl=.55+.45*sin(uTime*(7.+s.x*11.)+s.y*50.);vA=life*fl*(1.-ph*.45)*uFade;',
    '   vC=mix(vec3(1.,.26,.04),vec3(1.,.78,.4),clamp(s.z*(1.2-ph),0.,1.));sz=mix(1.4,4.4,s.w*s.z+.25*s.x);}',
    ' }',
    ' vec4 c=uVP*vec4(p,1.);',
    ' gl_Position=c;',
    ' gl_PointSize=clamp(sz*uPx*uSize/max(c.w,.5),1.,64.);',
    '}'
  ].join('\n');
  var PTS_FS = HDR_F + NOISE + [
    'uniform float uMode;varying float vA;varying vec3 vC;varying vec2 vR;',
    'void main(){',
    ' vec2 q=gl_PointCoord-.5;float d=length(q)*2.;',
    ' if(uMode>1.5){',
    '  float a=(1.-smoothstep(.35,1.,d+(vn2(q*5.+vR*40.)-.5)*.7))*vA;',
    '  gl_FragColor=vec4(vC*a,a);',
    ' }else{',
    '  float a=exp(-d*d*4.)*vA;float core=exp(-d*d*18.)*vA;',
    '  gl_FragColor=vec4(vC*a+vec3(1.,.92,.75)*core*.55,1.);',
    ' }',
    '}'
  ].join('\n');

  /* ---------- additive radial glow / flash / shock ring ---------- */
  var GLOW_FS = HDR_F + [
    'uniform vec2 uPos;uniform float uAsp,uR,uI,uRingR,uRingI,uStreak;uniform vec3 uC;varying vec2 vUv;',
    'void main(){',
    ' vec2 d=(vUv-uPos)*vec2(uAsp,1.);float r=length(d);',
    ' float g=uI*exp(-r/uR)+uI*.8*exp(-r*r/(uR*uR*.08));',
    ' float ring=uRingI*exp(-pow((r-uRingR)/.014,2.))+uRingI*.35*exp(-pow((r-uRingR)/.06,2.));',
    ' float st=uStreak*exp(-abs(d.y)*110.)*exp(-abs(d.x)*2.6);',
    ' gl_FragColor=vec4(uC*(g+ring+st),1.);',
    '}'
  ].join('\n');

  /* ---------- final multiply: typography zone, vignette, alpha fade ---------- */
  var OVER_FS = HDR_F + [
    'uniform float uSafe,uAlpha,uAsp;varying vec2 vUv;',
    'void main(){',
    ' vec2 uv=vUv;',
    ' float left=mix(.34,1.,smoothstep(uSafe*.3,uSafe+.1,uv.x));',
    ' vec2 q=(uv-vec2(.64,.52))*vec2(1.,1.12);',
    ' float vig=1.-.6*smoothstep(.32,.92,length(q));',
    ' float f=left*vig*uAlpha;',
    ' gl_FragColor=vec4(vec3(f),1.);',
    '}'
  ].join('\n');

  /* ---------- slide 1: burning Temple backdrop ---------- */
  var BG2_FS = HDR_F + NOISE + [
    'uniform float uAsp,uTime,uE;varying vec2 vUv;',
    'void main(){',
    ' vec2 uv=vUv;vec2 p=vec2(uv.x*uAsp,uv.y);',
    ' vec3 col=mix(vec3(.06,.03,.02),vec3(.012,.008,.01),smoothstep(0.,.9,uv.y));',
    ' vec2 gp=vec2(.74*uAsp,-.15);float gd=length((p-gp)*vec2(.75,1.15));',
    ' float fl=.85+.1*sin(uTime*3.1)+.05*sin(uTime*7.9);',
    ' col+=vec3(.95,.33,.07)*exp(-gd*1.9)*.8*fl;',
    ' vec2 sp=vec2(p.x*1.7,p.y*1.35-uTime*.06);',
    ' float sm=fbm2(sp+fbm2(sp*1.5+uTime*.02)*1.3);',
    ' float smk=smoothstep(.42,.86,sm);',
    ' col=mix(col,col*.45+vec3(.24,.1,.045)*exp(-uv.y*2.2),smk*.75);',
    ' float fn=fbm2(vec2(p.x*4.,uv.y*3.5-uTime*1.5));',
    ' float flame=smoothstep(0.,.22,(.15-uv.y)+(fn-.5)*.24);',
    ' vec3 fc=mix(vec3(.85,.16,.02),vec3(1.,.72,.3),smoothstep(.2,.9,flame*(1.-uv.y*3.)));',
    ' col+=fc*flame*.85*smoothstep(.25,.7,uv.x);',
    ' col+=vec3(1.,.45,.12)*exp(-length((p-vec2(.72*uAsp,.5))*vec2(1.,.8))*3.)*uE;',
    ' gl_FragColor=vec4(col,1.);',
    '}'
  ].join('\n');

  /* ---------- slide 1: displaced, fractured Arch of Titus slab ---------- */
  var SLAB_COMMON = [
    'float slabMask(vec2 uv){',
    ' vec2 p=vec2(uv.x*.75,uv.y);',
    ' float d=min(min(p.x,.75-p.x),min(p.y,1.-p.y));',
    ' d=min(d,length((p-vec2(.75,0.))*vec2(1.,1.15))-.15);',
    ' d=min(d,length((p-vec2(0.,1.))*vec2(1.1,1.))-.12);',
    ' float n=fbm2(uv*vec2(2.3,3.)+vec2(3.1,7.7))*.11+vn2(uv*vec2(13.,17.))*.03+vn2(uv*vec2(48.,62.))*.012+vn2(uv*vec2(140.,180.))*.004;',
    ' return d-.008-n;',
    '}'
  ].join('\n') + '\n';
  var SLAB_VS = HDR_V + [
    'attribute vec3 aPos;attribute vec2 aUv;attribute vec3 aNor;attribute float aAo;',
    'uniform mat4 uVP;uniform mat3 uRot;uniform vec3 uTrans;uniform float uDepth;',
    'varying vec2 vUv;varying vec3 vWP;varying vec3 vN;varying float vAo;',
    'void main(){',
    ' vec3 lp=vec3(aPos.xy,aPos.z*uDepth);',
    ' vWP=uTrans+uRot*lp;vN=uRot*normalize(vec3(aNor.xy*uDepth,aNor.z));vUv=aUv;vAo=aAo;',
    ' gl_Position=uVP*vec4(vWP,1.);',
    '}'
  ].join('\n');
  var SLAB_FS = HDR_F + NOISE + SLAB_COMMON + [
    'uniform sampler2D uTex;uniform mat3 uRot;uniform vec3 uCam,uPtPos,uPtC;uniform float uFlash,uBump,uLit;',
    'varying vec2 vUv;varying vec3 vWP;varying vec3 vN;varying float vAo;',
    /* purple lens flare (bottom-right, image px ~675-720 x 705-855) -> neutral weathered marble */
    'vec3 deflare(vec3 c,vec2 uv){',
    ' vec2 q=(uv-vec2(.985,.81))/vec2(.075,.1);',
    ' float reg=1.-smoothstep(.55,1.,length(q));',
    ' if(reg<=0.)return c;',
    ' float pur=clamp((c.b-max(c.g,c.r*.92))*7.+.3,0.,1.);',
    ' vec3 stone=luma(c)*.84*vec3(1.2,.94,.78);',
    ' return mix(c,stone,reg*max(pur,.35));',
    '}',
    'float Ls(vec2 uv){return luma(deflare(texture2D(uTex,uv).rgb,uv));}',
    'void main(){',
    ' float m=slabMask(vUv);if(m<0.)discard;',
    ' vec3 c=deflare(texture2D(uTex,vUv).rgb,vUv);',
    ' float lowL=luma(deflare(texture2D(uTex,vUv,4.5).rgb,vUv));',
    ' vec3 alb=c*mix(1.,.62/(lowL+.1),.22);',
    ' alb=mix(vec3(luma(alb)),alb,.62)*vec3(1.,.95,.87)*.82;',
    ' float ex=1.6/1024.;',
    ' float tl=Ls(vUv+vec2(-ex,-ex)),tc=Ls(vUv+vec2(0.,-ex)),tr=Ls(vUv+vec2(ex,-ex));',
    ' float ml=Ls(vUv+vec2(-ex,0.)),mr=Ls(vUv+vec2(ex,0.));',
    ' float bl=Ls(vUv+vec2(-ex,ex)),bc=Ls(vUv+vec2(0.,ex)),br=Ls(vUv+vec2(ex,ex));',
    ' float gx=(tr+2.*mr+br)-(tl+2.*ml+bl);',
    ' float gy=(bl+2.*bc+br)-(tl+2.*tc+tr);',
    ' vec3 T=uRot[0],B=uRot[1];',
    ' vec3 n=normalize(normalize(vN)+(T*(-gx)+B*gy)*uBump);',
    ' float em=smoothstep(0.,.03,m);',
    ' vec3 rough=vec3(.6,.54,.47)*(.6+.45*vn2(vUv*130.))*.85;',
    ' alb=mix(rough,alb,em);',
    ' vec3 nn=vec3(vn2(vUv*95.),vn2(vUv*95.+5.2),.6)-vec3(.5,.5,0.);',
    ' n=normalize(mix(normalize(uRot*nn+n*.4),n,em));',
    ' float ao=mix(1.,clamp(vAo,.45,1.15),.6);',
    ' vec3 V=normalize(uCam-vWP);',
    ' vec3 Lv=uPtPos-vWP;float d=length(Lv);Lv/=d;',
    ' float att=1./(1.+.1*d*d);',
    ' float ndl=max(dot(n,Lv),0.);',
    ' vec3 moonL=normalize(vec3(-.6,.7,.55));',
    ' vec3 lit=vec3(.1,.088,.08)+vec3(.2,.22,.28)*max(dot(n,moonL),0.)*.55+vec3(.65,.26,.08)*max(.25-n.y,0.)*.4;',
    ' vec3 col=alb*(lit*uLit+uPtC*(.12+.88*ndl)*att*.8)*ao;',
    ' vec3 H=normalize(Lv+V);col+=uPtC*att*pow(max(dot(n,H),0.),26.)*.12*ao;',
    ' col+=alb*vec3(1.,.55,.25)*uFlash;',
    ' col*=mix(.72,1.,em);',
    ' gl_FragColor=vec4(tonemap(col),1.);',
    '}'
  ].join('\n');
  var SHELL_VS = HDR_V + [
    'attribute vec2 aUv;uniform mat4 uVP;uniform mat3 uRot;uniform vec3 uTrans;uniform vec2 uSize;uniform float uZ;',
    'varying vec2 vUv;varying vec3 vWP;',
    'void main(){vUv=aUv;vec3 lp=vec3((aUv.x-.5)*uSize.x,(.5-aUv.y)*uSize.y,uZ);vWP=uTrans+uRot*lp;gl_Position=uVP*vec4(vWP,1.);}'
  ].join('\n');
  var SHELL_FS = HDR_F + NOISE + SLAB_COMMON + [
    'uniform mat3 uRot;uniform vec3 uCam,uPtPos,uPtC;uniform float uZ,uLit;',
    'varying vec2 vUv;varying vec3 vWP;',
    'void main(){',
    ' float m=slabMask(vUv);if(m<0.||m>.045)discard;',
    ' vec2 p=vec2(vUv.x*.75,vUv.y);',
    ' float dl=p.x,dr=.75-p.x,dt=p.y,db=1.-p.y;',
    ' vec3 nl=dl<min(dr,min(dt,db))?vec3(-1.,0.,0.):(dr<min(dt,db)?vec3(1.,0.,0.):(dt<db?vec3(0.,1.,0.):vec3(0.,-1.,0.)));',
    ' nl.xy+=(vec2(vn2(vUv*70.+uZ*40.),vn2(vUv*70.+7.))-.5)*1.4;nl.z+=(vn2(vUv*50.+uZ*20.)-.5)*.8;',
    ' vec3 n=normalize(uRot*normalize(nl));',
    ' vec3 alb=vec3(.5,.43,.36)*(.6+.5*vn2(vUv*90.+uZ*30.));',
    ' vec3 Lv=uPtPos-vWP;float d=length(Lv);Lv/=d;float att=1./(1.+.1*d*d);',
    ' vec3 col=alb*(vec3(.05,.045,.05)*uLit+vec3(.15,.16,.2)*max(n.y,0.)*uLit+uPtC*max(dot(n,Lv),0.)*att);',
    ' col*=.75+.25*smoothstep(-.25,0.,uZ);',
    ' gl_FragColor=vec4(tonemap(col),1.);',
    '}'
  ].join('\n');

  /* ---------- slide 2: forge backdrop ---------- */
  var BG3_FS = HDR_F + NOISE + [
    'uniform float uAsp,uTime,uE;uniform vec2 uStrike;varying vec2 vUv;',
    'void main(){',
    ' vec2 uv=vUv;vec2 p=vec2(uv.x*uAsp,uv.y);',
    ' float st=fbm2(p*3.5);',
    ' vec3 col=vec3(.03,.027,.028)*(.65+.7*st);',
    ' float cr=0.;',
    ' col*=1.-cr*.35;',
    ' vec2 fp=vec2(1.05*uAsp,-.08);float fd=length(p-fp);',
    ' float pulse=.85+.12*sin(uTime*1.7)+.05*sin(uTime*5.3);',
    ' col+=vec3(.95,.32,.06)*exp(-fd*1.7)*.6*pulse;',
    ' col+=vec3(.5,.16,.04)*exp(-uv.y*5.)*.22*(.6+.4*fbm2(vec2(p.x*3.,uTime*.25)));',
    ' col+=cr*vec3(.6,.2,.04)*exp(-fd*2.4)*.8*pulse;',
    ' vec2 hp=vec2(uStrike.x*uAsp,uStrike.y);float hd=length(p-hp);',
    ' col+=vec3(.15,.095,.06)*exp(-hd*1.5);',
    ' col+=vec3(.05,.035,.025)*smoothstep(.45,.85,fbm2(p*1.8+vec2(0.,-uTime*.04)));',
    ' col+=vec3(1.,.55,.2)*exp(-hd*2.2)*uE;',
    ' gl_FragColor=vec4(col,1.);',
    '}'
  ].join('\n');

  /* ---------- slide 2: thick bronze coins ---------- */
  var COIN_VS = HDR_V + [
    'attribute vec3 aPos;attribute vec3 aNor;attribute float aPart;',
    'uniform mat4 uVP;uniform mat3 uRot;uniform vec3 uTrans;uniform float uScale,uSeed;',
    'varying vec3 vOP;varying vec3 vWP;varying vec3 vN;varying float vPart;',
    'void main(){',
    ' vec3 p=aPos;float a=atan(p.y,p.x+1e-6);',
    ' float wob=1.+.032*sin(3.*a+uSeed*6.)+.02*sin(5.*a+uSeed*11.)+.012*sin(9.*a+uSeed*3.);',
    ' vec3 pp=vec3(p.xy*wob,p.z);',
    ' vOP=p;vPart=aPart;',
    ' vWP=uTrans+uRot*(pp*uScale);vN=uRot*aNor;',
    ' gl_Position=uVP*vec4(vWP,1.);',
    '}'
  ].join('\n');
  var COIN_FS = HDR_F + NOISE + [
    'uniform sampler2D uAlb,uNrm;uniform vec2 uCellF,uCellB;uniform mat3 uRot;',
    'uniform vec3 uCam,uKeyL,uKeyC,uRimL,uRimC,uForgePos,uForgeC,uFlashPos;uniform float uFlash,uSeed,uLit;',
    'varying vec3 vOP;varying vec3 vWP;varying vec3 vN;varying float vPart;',
    'float Dggx(float nh,float a){float a2=a*a;float d=nh*nh*(a2-1.)+1.;return a2/(3.14159*d*d+1e-4);}',
    'vec3 Fs(vec3 f0,float vh){return f0+(1.-f0)*pow(1.-vh,5.);}',
    'void main(){',
    ' vec2 q=vOP.xy;float r=length(q);',
    ' vec3 tObj=normalize(vec3(-q.y,q.x,0.)+vec3(1e-4,0.,0.));',
    ' vec3 nObj;vec3 alb;float rough;',
    ' float face=step(vPart,3.5);',
    ' bool back=(vPart>.5&&vPart<1.5)||(vPart>2.5&&vPart<3.5);',
    ' vec2 tc=q*(240./256.)*.5;',
    ' vec2 cuv=back?vec2(.5-tc.x,.5-tc.y):vec2(.5+tc.x,.5-tc.y);',
    ' vec2 auv=(back?uCellB:uCellF)+cuv*.5;',
    ' if(vPart<1.5){',
    '  vec3 mm=texture2D(uNrm,auv).xyz*2.-1.;',
    '  nObj=back?vec3(-mm.x,mm.y,-mm.z):mm;',
    '  alb=texture2D(uAlb,auv).rgb;',
    ' }else if(vPart<3.5){',
    '  nObj=vec3(0.,0.,1.);',
    '  alb=texture2D(uAlb,auv).rgb*.8;',
    ' }else{',
    '  float an=atan(q.y,q.x);',
    '  float reed=sin(an*118.+uSeed*5.);',
    '  vec3 rad=vec3(q/max(r,1e-3),0.);',
    '  float ham=vn2(vec2(an*14.,vOP.z*30.)+uSeed*9.);',
    '  nObj=normalize(rad+tObj*reed*.32+vec3(0.,0.,(ham-.5)*.9));',
    '  alb=vec3(.36,.25,.16)*(.75+.45*ham)*(.85+.15*reed);',
    ' }',
    ' vec3 n=(vPart>1.5&&vPart<3.5)?normalize(vN):normalize(uRot*nObj);',
    ' if(vPart>1.5&&vPart<3.5){float aa=atan(q.y,q.x);n=normalize(n+uRot*vec3(sin(aa*23.+uSeed*7.)*.06,cos(aa*17.+uSeed*3.)*.06,0.));}',
    ' float L=luma(alb);',
    ' rough=mix(.52,.32,smoothstep(.18,.5,L));',
    ' vec3 f0=mix(vec3(.62,.42,.27),alb*1.7,.45);',
    ' vec3 V=normalize(uCam-vWP);float nv=max(dot(n,V),0.);',
    ' vec3 T=normalize(uRot*tObj);',
    ' vec3 col=vec3(0.);',
    ' float aw=vPart>3.5?1.:.35;',
    /* key light */
    ' {vec3 Lk=uKeyL;vec3 H=normalize(Lk+V);float nl=max(dot(n,Lk),0.);float nh=max(dot(n,H),0.);float vh=max(dot(V,H),0.);',
    '  float a=rough*rough;vec3 F=Fs(f0,vh);',
    '  col+=uKeyC*nl*(alb*.38+Dggx(nh,a)*F/(4.*vh*vh+.05)*.25);',
    '  float th=dot(T,H);col+=uKeyC*f0*pow(max(1.-th*th,0.),70.)*nl*aw*1.2;}',
    /* forge point */
    ' {vec3 Lf=uForgePos-vWP;float d=length(Lf);Lf/=d;float att=1./(1.+.05*d*d);vec3 H=normalize(Lf+V);',
    '  float nl=max(dot(n,Lf),0.);float nh=max(dot(n,H),0.);float vh=max(dot(V,H),0.);float a=rough*rough;',
    '  col+=uForgeC*att*nl*(alb*.45+Dggx(nh,a)*Fs(f0,vh)/(4.*vh*vh+.05)*.25);',
    '  float th=dot(T,H);col+=uForgeC*att*f0*pow(max(1.-th*th,0.),60.)*nl*aw;}',
    /* rim */
    ' {vec3 H=normalize(uRimL+V);float nl=max(dot(n,uRimL),0.);col+=uRimC*nl*(alb*.2+pow(max(dot(n,H),0.),40.)*f0*1.5);}',
    /* strike flash */
    ' {vec3 Lf=uFlashPos-vWP;float d=length(Lf);Lf/=d;col+=vec3(1.,.8,.5)*uFlash/(1.+d*d)*max(dot(n,Lf),0.)*(alb+f0*.6);}',
    /* environment reflection */
    ' vec3 rr=reflect(-V,n);',
    ' vec3 env=vec3(.02,.016,.014)+vec3(.55,.22,.06)*smoothstep(0.,-.9,rr.y)*.55',
    '   +vec3(1.,.86,.66)*smoothstep(.9,.985,dot(rr,normalize(vec3(-.5,.55,.65))))*1.4',
    '   +vec3(1.,.45,.12)*smoothstep(.82,.97,dot(rr,normalize(vec3(.8,-.3,.5))))*.9;',
    ' col+=env*Fs(f0,nv)*(1.-rough*.55)*(.55+.45*smoothstep(.1,.45,L));',
    ' col*=uLit;',
    ' gl_FragColor=vec4(tonemap(col*1.15),1.);',
    '}'
  ].join('\n');

  /* ---------- slide 2: incandescent spark streaks ---------- */
  var SPARK_VS = HDR_V + [
    'attribute vec4 aS;attribute vec2 aC;',
    'uniform mat4 uVP;uniform vec3 uO;uniform float uTau,uPx;uniform vec2 uRes;',
    'varying float vA;varying vec2 vC;varying float vHeat;',
    'vec3 sp(float tau,vec3 v){float k=1.4;vec3 p=uO+v*(1.-exp(-k*tau))/k;p.y-=.5*6.5*tau*tau;return p;}',
    'void main(){',
    ' vA=0.;vC=aC;vHeat=0.;',
    ' float th=aS.x*6.28318;float zz=mix(-.5,1.,aS.y);float rr=sqrt(max(1.-zz*zz,0.));',
    ' vec3 dir=normalize(vec3(cos(th)*rr,sin(th)*rr*.9+.45,zz*.8+.25));',
    ' float spd=mix(2.6,10.5,aS.z*aS.z);',
    ' float delay=aS.w*.1;float tau=uTau-delay;',
    ' float life=mix(.45,1.55,fract(aS.w*7.31+aS.x*3.17));',
    ' if(tau<=0.||tau>life){gl_Position=vec4(2.,2.,2.,1.);return;}',
    ' vec3 v=dir*spd;',
    ' vec3 ph=sp(tau,v),pt=sp(max(tau-.04-.03*aS.z,0.),v);',
    ' vec4 ch=uVP*vec4(ph,1.),ct=uVP*vec4(pt,1.);',
    ' vec2 sh=ch.xy/ch.w,st=ct.xy/ct.w;',
    ' vec2 dpx=(sh-st)*uRes*.5;float ln=length(dpx);',
    ' vec2 dr=ln>.001?dpx/ln:vec2(1.,0.);vec2 pr=vec2(-dr.y,dr.x);',
    ' float w=mix(1.1,2.5,aS.z)*uPx;',
    ' vec2 base=mix(st,sh,aC.x);float wz=mix(ct.w,ch.w,aC.x);float zc=mix(ct.z/ct.w,ch.z/ch.w,aC.x);',
    ' vec2 off=(pr*aC.y*w+dr*(aC.x*2.-1.)*w)/(uRes*.5);',
    ' gl_Position=vec4((base+off)*wz,zc*wz,wz);',
    ' float lf=tau/life;vA=(1.-lf)*(1.-lf*.6);vHeat=1.-lf;',
    '}'
  ].join('\n');
  var SPARK_FS = HDR_F + [
    'varying float vA;varying vec2 vC;varying float vHeat;',
    'void main(){',
    ' float edge=1.-abs(vC.y);',
    ' float a=vA*smoothstep(0.,.7,edge)*mix(.2,1.,vC.x);',
    ' vec3 c=mix(vec3(1.,.3,.05),vec3(1.,.93,.72),vHeat*vHeat);',
    ' gl_FragColor=vec4(c*a*2.2,1.);',
    '}'
  ].join('\n');

  /* ================================================================== */
  /* Asset preparation                                                  */
  /* ================================================================== */
  /* The 4 complete coins in 03-bar-kokhba-coins.webp (960x640), measured as ellipses
     (museum photo is shot at an angle, so faces are foreshortened vertically).
     The 5th coin clipped at the top-right corner (~x 790-910, y 0-60) is deliberately excluded. */
  var COIN_SRC = [
    { name: 'twin trumpets', cx: 239, cy: 233, rx: 53, ry: 42 },
    { name: 'lulav / palm', cx: 420, cy: 230, rx: 51, ry: 40 },
    { name: 'lyre', cx: 593, cy: 231, rx: 55, ry: 44 },
    { name: 'grape cluster', cx: 398, cy: 490, rx: 60, ry: 44 }
  ];
  var COIN_INSET = 0.94;
  function imgReady(img) { return !!(img && img.complete && (img.naturalWidth || img.width)); }

  function buildCoinAtlas(img) {
    var S = 1024, CELL = 512, R = 240;
    var cv = document.createElement('canvas'); cv.width = cv.height = S;
    var g = cv.getContext('2d');
    g.fillStyle = 'rgb(40,28,18)'; g.fillRect(0, 0, S, S);
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    var sx = iw / 960, sy = ih / 640;
    g.imageSmoothingEnabled = true; try { g.imageSmoothingQuality = 'high'; } catch (e) { }
    COIN_SRC.forEach(function (c, k) {
      var ox = (k % 2) * CELL + CELL / 2, oy = Math.floor(k / 2) * CELL + CELL / 2;
      g.save(); g.beginPath(); g.arc(ox, oy, R, 0, TAU); g.clip();
      g.drawImage(img, (c.cx - c.rx * COIN_INSET) * sx, (c.cy - c.ry * COIN_INSET) * sy,
        2 * c.rx * COIN_INSET * sx, 2 * c.ry * COIN_INSET * sy, ox - R, oy - R, 2 * R, 2 * R);
      g.restore();
    });
    var id = g.getImageData(0, 0, S, S), d = id.data;
    var Hh = new Float32Array(S * S);
    for (var k = 0; k < 4; k++) {
      var ox = (k % 2) * CELL + CELL / 2, oy = Math.floor(k / 2) * CELL + CELL / 2;
      var n = 0, sL = 0, sxL = 0, syL = 0, sxx = 0, syy = 0, x, y, i, L;
      for (y = -R; y <= R; y++) for (x = -R; x <= R; x++) {
        var rr = Math.sqrt(x * x + y * y) / R; if (rr > 0.85) continue;
        i = ((oy + y) * S + (ox + x)) * 4;
        L = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
        var nx = x / R, ny = y / R;
        n++; sL += L; sxL += nx * L; syL += ny * L; sxx += nx * nx; syy += ny * ny;
      }
      var mean = sL / n, bx = sxL / sxx, by = syL / syy;
      var vs = 0;
      for (y = -R; y <= R; y++) for (x = -R; x <= R; x++) {
        if (Math.sqrt(x * x + y * y) / R > 0.85) continue;
        i = ((oy + y) * S + (ox + x)) * 4;
        L = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255 - bx * x / R - by * y / R;
        vs += (L - mean) * (L - mean);
      }
      var std = Math.sqrt(vs / n) || 0.1;
      for (y = -CELL / 2; y < CELL / 2; y++) for (x = -CELL / 2; x < CELL / 2; x++) {
        var px = ox + x, py = oy + y; i = (py * S + px) * 4;
        var r2 = Math.sqrt(x * x + y * y) / R;
        if (r2 > 1) {
          var e = sat((r2 - 1) * 8);
          d[i] = 46 - 10 * e; d[i + 1] = 32 - 8 * e; d[i + 2] = 21 - 6 * e;
          Hh[py * S + px] = 0.1;
          continue;
        }
        var r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
        L = 0.299 * r + 0.587 * gg + 0.114 * b;
        var Ld = L - bx * x / R - by * y / R;
        var Ln = clamp(0.38 + (Ld - mean) / std * 0.15, 0.03, 0.95);
        var edgeDark = 1 - 0.6 * sstep(0.84, 1.0, r2);
        var lip = Math.exp(-Math.pow((r2 - 0.9) / 0.035, 2)) * 0.08;
        Ln = Ln * edgeDark + lip;
        var s = Ln / Math.max(L, 0.02);
        var br = r * s, bg = gg * s, bb = b * s;
        var mr = 1.14 * Ln, mg = 0.80 * Ln, mb = 0.54 * Ln;
        d[i] = clamp((br * 0.4 + mr * 0.6) * 255, 0, 255);
        d[i + 1] = clamp((bg * 0.4 + mg * 0.6) * 255, 0, 255);
        d[i + 2] = clamp((bb * 0.4 + mb * 0.6) * 255, 0, 255);
        Hh[py * S + px] = Ln * edgeDark + 0.06 * (1 - r2 * r2);
      }
    }
    g.putImageData(id, 0, 0);
    /* height blur (2x box r=1) then Sobel -> tangent-space normal map */
    var tmp = new Float32Array(S * S);
    function blur(src, dst) {
      for (var y = 0; y < S; y++) for (var x = 0; x < S; x++) {
        var a = 0, c = 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue; a += src[yy * S + xx]; c++;
        }
        dst[y * S + x] = a / c;
      }
    }
    blur(Hh, tmp); blur(tmp, Hh); blur(Hh, tmp); blur(tmp, Hh); blur(Hh, tmp); blur(tmp, Hh);
    var nc = document.createElement('canvas'); nc.width = nc.height = S;
    var ng = nc.getContext('2d'); var nid = ng.createImageData(S, S), nd = nid.data;
    var STR = 1.9;
    for (var y2 = 0; y2 < S; y2++) for (var x2 = 0; x2 < S; x2++) {
      var xm = Math.max(x2 - 1, 0), xp = Math.min(x2 + 1, S - 1), ym = Math.max(y2 - 1, 0), yp = Math.min(y2 + 1, S - 1);
      var hu = (Hh[ym * S + xp] + 2 * Hh[y2 * S + xp] + Hh[yp * S + xp]) - (Hh[ym * S + xm] + 2 * Hh[y2 * S + xm] + Hh[yp * S + xm]);
      var hv = (Hh[yp * S + xm] + 2 * Hh[yp * S + x2] + Hh[yp * S + xp]) - (Hh[ym * S + xm] + 2 * Hh[ym * S + x2] + Hh[ym * S + xp]);
      var vx = -hu * STR, vy = hv * STR, vz = 1, l = Math.sqrt(vx * vx + vy * vy + vz * vz);
      var o = (y2 * S + x2) * 4;
      nd[o] = (vx / l * 0.5 + 0.5) * 255; nd[o + 1] = (vy / l * 0.5 + 0.5) * 255; nd[o + 2] = (vz / l * 0.5 + 0.5) * 255; nd[o + 3] = 255;
    }
    ng.putImageData(nid, 0, 0);
    return { albedo: cv, normal: nc };
  }

  /* Arch of Titus relief: 80x104 quads, heights from luminance (local relief + broad mass) */
  var SLAB_GX = 80, SLAB_GY = 104, SLAB_W = 2.55, SLAB_H = 3.4;
  function buildSlabMesh(img) {
    var GX = SLAB_GX, GY = SLAB_GY, SW = GX * 2 + 1, SH = GY * 2 + 1;
    var cv = document.createElement('canvas'); cv.width = SW; cv.height = SH;
    var g = cv.getContext('2d'); g.drawImage(img, 0, 0, SW, SH);
    var d = g.getImageData(0, 0, SW, SH).data;
    var L = new Float32Array(SW * SH), i, x, y;
    for (i = 0; i < SW * SH; i++) {
      var r = d[i * 4] / 255, gg = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255;
      var l = 0.299 * r + 0.587 * gg + 0.114 * b;
      var ux = (i % SW) / (SW - 1), vy = Math.floor(i / SW) / (SH - 1);
      var qx = (ux - 0.985) / 0.075, qy = (vy - 0.81) / 0.1;
      if (Math.sqrt(qx * qx + qy * qy) < 1 && b > Math.max(gg, r * 0.92)) l *= 0.84;
      L[i] = l;
    }
    function boxBlur(src, rad) {
      var a = new Float32Array(SW * SH), o = new Float32Array(SW * SH), xx, yy, k, s, c;
      for (yy = 0; yy < SH; yy++) for (xx = 0; xx < SW; xx++) {
        s = 0; c = 0; for (k = -rad; k <= rad; k++) { var X = xx + k; if (X < 0 || X >= SW) continue; s += src[yy * SW + X]; c++; }
        a[yy * SW + xx] = s / c;
      }
      for (yy = 0; yy < SH; yy++) for (xx = 0; xx < SW; xx++) {
        s = 0; c = 0; for (k = -rad; k <= rad; k++) { var Y = yy + k; if (Y < 0 || Y >= SH) continue; s += a[Y * SW + xx]; c++; }
        o[yy * SW + xx] = s / c;
      }
      return o;
    }
    var Ls = boxBlur(boxBlur(L, 1), 1);
    var Lb = boxBlur(boxBlur(L, 12), 12);
    var NV = (GX + 1) * (GY + 1);
    var Hm = new Float32Array(NV);
    for (y = 0; y <= GY; y++) for (x = 0; x <= GX; x++) {
      var si = (y * 2) * SW + x * 2;
      var u = x / GX, v = y / GY;
      var rel = Ls[si] - Lb[si];
      var h = 0.16 * Lb[si] + 0.62 * rel + 0.25 * Math.max(rel, 0);
      h = Math.max(h, 0.01);
      var px = u * 0.75, py = v;
      var de = Math.min(px, 0.75 - px, py, 1 - py,
        Math.hypot(px - 0.75, py * 1.15) - 0.15, Math.hypot(px * 1.1, py - 1) - 0.12);
      h *= 0.25 + 0.75 * sstep(0.02, 0.16, de);
      Hm[y * (GX + 1) + x] = h;
    }
    var Hb = new Float32Array(NV);
    for (y = 0; y <= GY; y++) for (x = 0; x <= GX; x++) {
      var s = 0, c = 0;
      for (var dy = -3; dy <= 3; dy++) for (var dx = -3; dx <= 3; dx++) {
        var X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X > GX || Y > GY) continue; s += Hm[Y * (GX + 1) + X]; c++;
      }
      Hb[y * (GX + 1) + x] = s / c;
    }
    var dxw = SLAB_W / GX, dyw = SLAB_H / GY;
    var vb = new Float32Array(NV * 9), p = 0;
    for (y = 0; y <= GY; y++) for (x = 0; x <= GX; x++) {
      var id = y * (GX + 1) + x;
      var hl = Hm[y * (GX + 1) + Math.max(x - 1, 0)], hr = Hm[y * (GX + 1) + Math.min(x + 1, GX)];
      var hu = Hm[Math.max(y - 1, 0) * (GX + 1) + x], hd = Hm[Math.min(y + 1, GY) * (GX + 1) + x];
      var dhdx = (hr - hl) / (2 * dxw), dhdy = (hu - hd) / (2 * dyw);
      var nn = v3norm([-dhdx, -dhdy, 1]);
      var ao = clamp(1 + (Hm[id] - Hb[id]) * 5, 0.45, 1.15);
      vb[p++] = (x / GX - 0.5) * SLAB_W; vb[p++] = (0.5 - y / GY) * SLAB_H; vb[p++] = Hm[id];
      vb[p++] = x / GX; vb[p++] = y / GY;
      vb[p++] = nn[0]; vb[p++] = nn[1]; vb[p++] = nn[2];
      vb[p++] = ao;
    }
    var ib = new Uint16Array(GX * GY * 6), q = 0;
    for (y = 0; y < GY; y++) for (x = 0; x < GX; x++) {
      var a0 = y * (GX + 1) + x, a1 = a0 + 1, a2 = a0 + GX + 1, a3 = a2 + 1;
      ib[q++] = a0; ib[q++] = a2; ib[q++] = a1; ib[q++] = a1; ib[q++] = a2; ib[q++] = a3;
    }
    return { vb: vb, ib: ib };
  }

  function buildCube() {
    var F = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]
    ];
    var out = [];
    F.forEach(function (f) {
      var n = f[0], u = f[1], v = f[2], c = [];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (s) {
        c.push([n[0] * 0.5 + u[0] * 0.5 * s[0] + v[0] * 0.5 * s[1], n[1] * 0.5 + u[1] * 0.5 * s[0] + v[1] * 0.5 * s[1], n[2] * 0.5 + u[2] * 0.5 * s[0] + v[2] * 0.5 * s[1]]);
      });
      [0, 1, 2, 0, 2, 3].forEach(function (k) { out.push(c[k][0], c[k][1], c[k][2], n[0], n[1], n[2]); });
    });
    return new Float32Array(out);
  }

  function buildCoinMesh() {
    var SEG = 128, T = 0.09, TR = 0.062, FR = 0.9;
    var v = [], idx = [], i, a;
    function push(x, y, z, nx, ny, nz, part) { v.push(x, y, z, nx, ny, nz, part); return v.length / 7 - 1; }
    [1, -1].forEach(function (sd) {
      var part = sd > 0 ? 0 : 1, c = push(0, 0, sd * T, 0, 0, sd, part), ring = [];
      for (i = 0; i <= SEG; i++) { a = i / SEG * TAU; ring.push(push(Math.cos(a) * FR, Math.sin(a) * FR, sd * T, 0, 0, sd, part)); }
      for (i = 0; i < SEG; i++) idx.push(c, ring[i], ring[i + 1]);
      var bp = sd > 0 ? 2 : 3, dr = 1 - FR, dz = T - TR, ln = Math.hypot(dr, dz), r1 = [], r2 = [];
      for (i = 0; i <= SEG; i++) {
        a = i / SEG * TAU; var ca = Math.cos(a), sa = Math.sin(a);
        var nx = ca * dz / ln, ny = sa * dz / ln, nz = sd * dr / ln;
        r1.push(push(ca * FR, sa * FR, sd * T, nx, ny, nz, bp));
        r2.push(push(ca, sa, sd * TR, nx, ny, nz, bp));
      }
      for (i = 0; i < SEG; i++) idx.push(r1[i], r2[i], r2[i + 1], r1[i], r2[i + 1], r1[i + 1]);
    });
    var a1 = [], a2 = [];
    for (i = 0; i <= SEG; i++) {
      a = i / SEG * TAU; var ca2 = Math.cos(a), sa2 = Math.sin(a);
      a1.push(push(ca2, sa2, TR, ca2, sa2, 0, 4)); a2.push(push(ca2, sa2, -TR, ca2, sa2, 0, 4));
    }
    for (i = 0; i < SEG; i++) idx.push(a1[i], a2[i], a2[i + 1], a1[i], a2[i + 1], a1[i + 1]);
    return { vb: new Float32Array(v), ib: new Uint16Array(idx) };
  }

  /* ================================================================== */
  /* Module                                                             */
  /* ================================================================== */
  function create(gl, assets, shared) {
    shared = shared || {};
    assets = assets || window.HOC_ASSETS || [];
    var errors = [], disposed = false;
    var ownBuffers = [], ownTextures = [], programs = [];
    var MAXA = Math.min(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8, 16);

    function program(vs, fs, label) {
      function sh(type, src) {
        var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
          var log = gl.getShaderInfoLog(s); errors.push(label + ': ' + log);
          if (window.console) console.error('[HOC_LIVING_ANCIENT] ' + label, log);
        }
        return s;
      }
      var p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
        errors.push(label + ' link: ' + gl.getProgramInfoLog(p));
        if (window.console) console.error('[HOC_LIVING_ANCIENT] link ' + label, gl.getProgramInfoLog(p));
      }
      gl.deleteShader(v); gl.deleteShader(f);
      programs.push(p);
      var uc = {}, ac = {};
      var P = {
        p: p,
        u: function (n) { if (!(n in uc)) uc[n] = gl.getUniformLocation(p, n); return uc[n]; },
        a: function (n) { if (!(n in ac)) ac[n] = gl.getAttribLocation(p, n); return ac[n]; },
        f1: function (n, x) { gl.uniform1f(P.u(n), x); return P; },
        f2: function (n, x, y) { gl.uniform2f(P.u(n), x, y); return P; },
        f3: function (n, v) { gl.uniform3f(P.u(n), v[0], v[1], v[2]); return P; },
        i1: function (n, x) { gl.uniform1i(P.u(n), x); return P; },
        m3: function (n, m) { gl.uniformMatrix3fv(P.u(n), false, m); return P; },
        m4: function (n, m) { gl.uniformMatrix4fv(P.u(n), false, m); return P; }
      };
      return P;
    }
    function buffer(data, target) {
      target = target || gl.ARRAY_BUFFER;
      var b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW);
      ownBuffers.push(b); return b;
    }
    function use(P, buf, layout, strideFloats, ibuf) {
      gl.useProgram(P.p);
      for (var i = 0; i < MAXA; i++) gl.disableVertexAttribArray(i);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      for (var k = 0; k < layout.length; k++) {
        var loc = P.a(layout[k][0]); if (loc < 0) continue;
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, layout[k][1], gl.FLOAT, false, strideFloats * 4, layout[k][2] * 4);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf || null);
    }
    function texFromCanvas(cv) {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var an = gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      ownTextures.push(t);
      return t;
    }

    /* ---------- programs ---------- */
    var P = {
      sky: program(FS_VS, SKY_FS, 'sky'),
      beam: program(FS_VS, BEAM_FS, 'beams'),
      over: program(FS_VS, OVER_FS, 'overlay'),
      glow: program(FS_VS, GLOW_FS, 'glow'),
      bg2: program(FS_VS, BG2_FS, 'bg-temple'),
      bg3: program(FS_VS, BG3_FS, 'bg-forge'),
      stone: program(STONE_VS, STONE_FS, 'stone'),
      floor: program(FLOOR_VS, FLOOR_FS, 'floor'),
      slab: program(SLAB_VS, SLAB_FS, 'slab'),
      shell: program(SHELL_VS, SHELL_FS, 'slab-shell'),
      coin: program(COIN_VS, COIN_FS, 'coin'),
      pts: program(PTS_VS, PTS_FS, 'particles'),
      spark: program(SPARK_VS, SPARK_FS, 'sparks')
    };

    /* ---------- static geometry ---------- */
    var quadBuf = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    var cubeBuf = buffer(buildCube());
    var floorBuf = buffer(new Float32Array([-2.5, 0, 14, 9, 0, 14, -2.5, 0, -50, 9, 0, -50]));
    var shellBuf = buffer(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
    var coinMesh = buildCoinMesh();
    var coinVB = buffer(coinMesh.vb), coinIB = buffer(coinMesh.ib, gl.ELEMENT_ARRAY_BUFFER), coinCount = coinMesh.ib.length;

    var R0 = rng(66070);
    var NDUST = 420, NEMB = 180, NASH = 90, NEMB3 = 70;
    var seeds = new Float32Array((NDUST + NEMB + NASH + NEMB3) * 4);
    for (var si = 0; si < seeds.length; si++) seeds[si] = R0();
    var seedBuf = buffer(seeds);

    var NSPARK = 150;
    var spv = new Float32Array(NSPARK * 4 * 6), spi = new Uint16Array(NSPARK * 6);
    var RS = rng(1321);
    for (var s = 0; s < NSPARK; s++) {
      var sd = [RS(), RS(), RS(), RS()];
      var corners = [[0, -1], [1, -1], [1, 1], [0, 1]];
      for (var c = 0; c < 4; c++) {
        var o = (s * 4 + c) * 6;
        spv[o] = sd[0]; spv[o + 1] = sd[1]; spv[o + 2] = sd[2]; spv[o + 3] = sd[3]; spv[o + 4] = corners[c][0]; spv[o + 5] = corners[c][1];
      }
      var b0 = s * 4; spi.set([b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3], s * 6);
    }
    var sparkVB = buffer(spv), sparkIB = buffer(spi, gl.ELEMENT_ARRAY_BUFFER);

    /* ---------- lazily built image-derived resources ---------- */
    function getImage(k) {
      var im = shared.images && shared.images[k];
      if (imgReady(im)) return im;
      if (!getImage.cache) getImage.cache = {};
      var cached = getImage.cache[k];
      if (!cached && assets[k] && assets[k].dataUri) {
        cached = getImage.cache[k] = new Image(); cached.src = assets[k].dataUri;
      }
      return imgReady(cached) ? cached : null;
    }
    var slab = null, coins = null, titusTex = null;
    function ensureSlab() {
      if (slab) return slab;
      var img = getImage(0); if (!img) return null;
      try {
        var m = buildSlabMesh(img);
        slab = { vb: buffer(m.vb), ib: buffer(m.ib, gl.ELEMENT_ARRAY_BUFFER), count: m.ib.length };
      } catch (e) { errors.push('slab: ' + e); slab = null; }
      return slab;
    }
    function getTitusTex() {
      if (shared.textures && shared.textures[0]) return shared.textures[0];
      if (titusTex) return titusTex;
      var img = getImage(0); if (!img) return null;
      var cv = document.createElement('canvas'); cv.width = cv.height = 1024;
      cv.getContext('2d').drawImage(img, 0, 0, 1024, 1024);
      titusTex = texFromCanvas(cv);
      return titusTex;
    }
    function ensureCoins() {
      if (coins) return coins;
      var img = getImage(1); if (!img) return null;
      try {
        var at = buildCoinAtlas(img);
        coins = { alb: texFromCanvas(at.albedo), nrm: texFromCanvas(at.normal), canvas: at };
      } catch (e) { errors.push('coins: ' + e); coins = null; }
      return coins;
    }

    /* ---------- scene data ---------- */
    var MONO = [];
    for (var mi = 0; mi < 9; mi++) {
      var side = mi % 2 === 0 ? 1 : -1, mz = -0.5 - mi * 4.0;
      MONO.push({
        x: pathX(mz) + side * 1.3, z: mz, side: side,
        h: 3.9 + 0.45 * Math.sin(mi * 1.9 + 0.4) + (mi === 0 ? 0.3 : 0),
        w: 0.98 + 0.1 * Math.sin(mi * 2.7), d: 0.66, seed: mi * 3.7 + 1.3
      });
    }
    var TERR = [];
    var k1;
    /* stepped Judean hill terraces: 11 descending to the left, 5 to the right, 5 down the far valley */
    for (k1 = 1; k1 <= 8; k1++) TERR.push({ c: [-2.5 - 2.3 * k1 + 1.15, (-1.05 * k1 - 40) / 2, -18 - k1 * 0.6], s: [2.3, 40 - 1.05 * k1, 64 + k1 * 1.2], seed: k1 });
    for (k1 = 1; k1 <= 5; k1++) TERR.push({ c: [9 + 2.2 * k1 - 1.1, (-0.55 * k1 - 40) / 2, -18], s: [2.2, 40 - 0.55 * k1, 64], seed: 20 + k1 });
    for (k1 = 1; k1 <= 5; k1++) TERR.push({ c: [0, (-0.6 * k1 - 40) / 2, -50 - 5 * k1 + 2.5], s: [90, 40 - 0.6 * k1, 5], seed: 40 + k1 });

    /* Temple blocks: 13 arch voussoirs, 10 pier ashlars, 13 wall ashlars behind the relief */
    var BLOCKS = [];
    var RB = rng(7070);
    (function () {
      var i, a;
      for (i = 0; i < 13; i++) {
        a = PI * (i + 0.5) / 13;
        BLOCKS.push({ home: [Math.cos(a) * 1.72, 0.95 + Math.sin(a) * 1.72, -0.24], rz: a - PI / 2, size: [0.4, 0.62, 0.52], taper: 0.15, kind: 0 });
      }
      for (i = 0; i < 10; i++) {
        var sdx = i < 5 ? -1 : 1, row = i % 5;
        BLOCKS.push({ home: [sdx * 1.55 + (row % 2) * 0.08 * sdx, -1.62 + row * 0.6, -0.28], rz: 0, size: [0.95, 0.46, 0.56], taper: 0, kind: 1 });
      }
      for (i = 0; i < 13; i++) {
        var col = i % 3, rw = Math.floor(i / 3);
        var bx = i === 12 ? 0 : -0.78 + col * 0.78 + (rw % 2 ? 0.22 : -0.1);
        var by = i === 12 ? 1.9 : -1.3 + rw * 0.86;
        BLOCKS.push({ home: [bx, by, -0.62], rz: 0, size: [1.05, 0.5, 0.5], taper: 0, kind: 2 });
      }
      BLOCKS.forEach(function (b) {
        var dx = b.home[0], dy = b.home[1] - 0.15;
        var dir = v3norm([dx + (RB() - 0.5) * 0.8, dy + (RB() - 0.5) * 0.8, b.kind === 2 ? -0.5 - RB() * 0.8 : (RB() - 0.35) * 1.2]);
        if (dir[0] < 0) { dir[0] *= 0.18; dir[1] *= 1.3; dir[2] -= 0.35; }
        b.dir = v3norm(dir);
        b.dist = 1.0 + RB() * 1.5 + (b.kind === 2 ? 0.6 : 0);
        b.axis = v3norm([RB() - 0.5, RB() - 0.5, RB() - 0.5]);
        b.spin = (0.6 + RB() * 1.6) * (RB() < 0.5 ? -1 : 1);
        b.drift = (0.05 + RB() * 0.12) * (RB() < 0.5 ? -1 : 1);
        b.ph = RB() * TAU;
        b.seed = RB() * 50;
        b.delay = RB() * 0.18;
        var j = 0.9 + RB() * 0.2; b.size = [b.size[0] * j, b.size[1] * (0.92 + RB() * 0.16), b.size[2]];
        b.rot0 = m3mul(m3rotZ(b.rz + (RB() - 0.5) * 0.05), m3rotX((RB() - 0.5) * 0.04));
      });
    })();

    /* 6 coins: hero + 5 companions (cluster-local) */
    var CELLS = [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]];
    var COINS = [
      { home: [0.0, 0.0, 1.0], scale: 1.06, front: 2, back: 1, base: [0.18, -0.38, 0.05], axis: [0, 1, 0.12], w: 0, hero: true, spin: 6 * PI },
      { home: [-1.5, 1.25, -0.9], scale: 0.62, front: 0, back: 3, base: [0.4, 0.5, 0.3], axis: [0.2, 1, 0.3], w: 0.42, spin: 9 * PI },
      { home: [1.6, 1.45, -0.4], scale: 0.68, front: 1, back: 0, base: [-0.3, -0.6, -0.2], axis: [0.5, 1, -0.2], w: -0.36, spin: -8 * PI },
      { home: [1.5, -1.3, 0.3], scale: 0.66, front: 3, back: 2, base: [0.5, 0.35, 0.6], axis: [-0.3, 1, 0.4], w: 0.33, spin: 7 * PI },
      { home: [-1.3, -1.5, -0.2], scale: 0.58, front: 0, back: 2, base: [-0.5, 0.7, -0.1], axis: [0.6, 0.8, 0], w: -0.4, spin: -10 * PI },
      { home: [0.25, 2.1, -2.0], scale: 0.55, front: 1, back: 3, base: [0.2, -0.9, 0.4], axis: [0.1, 1, 0.5], w: 0.5, spin: 8 * PI }
    ];

    /* ---------- GL state helpers ---------- */
    function resetState(W, H) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.disable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ZERO);
      gl.disable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
      gl.clearColor(0, 0, 0, 1); gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    function restoreState() {
      gl.disable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ZERO);
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      for (var i = 0; i < MAXA; i++) gl.disableVertexAttribArray(i);
      gl.useProgram(null);
    }
    function fullscreen(Pr) { use(Pr, quadBuf, [['aP', 2, 0]], 2); }
    function drawQuad() { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    function additive() { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
    function camera(c, fovDeg, eye, tgt, near, far) {
      var fov = fovDeg * PI / 180;
      if (c.asp < 1.6) fov = 2 * Math.atan(Math.tan(fov / 2) * 1.6 / Math.max(c.asp, 0.4));
      var proj = m4persp(fov, c.asp, near, far), view = m4lookAt(eye, tgt, [0, 1, 0]);
      return { vp: m4mul(proj, view), eye: eye };
    }
    function glow(c, pos, I, R, col, ringR, ringI, streak) {
      fullscreen(P.glow);
      P.glow.f2('uPos', pos[0], pos[1]).f1('uAsp', c.asp).f1('uI', I).f1('uR', R).f3('uC', col)
        .f1('uRingR', ringR || 0).f1('uRingI', ringI || 0).f1('uStreak', streak || 0);
      drawQuad();
    }
    function particles(c, cam, mode, first, count, vmin, vmax, speed, fade, size) {
      use(P.pts, seedBuf, [['aS', 4, 0]], 4);
      P.pts.m4('uVP', cam.vp).f1('uTime', c.t).f1('uPx', c.px).f1('uMode', mode).f1('uSpeed', speed || 1)
        .f1('uFade', fade == null ? 1 : fade).f1('uSize', size || 7).f3('uMin', vmin).f3('uMax', vmax);
      gl.drawArrays(gl.POINTS, first, count);
    }
    function stoneScene(cam, o) {
      var S = P.stone;
      S.m4('uVP', cam.vp).f3('uCam', cam.eye).f3('uSunL', o.sunL).f3('uSunC', o.sunC)
        .f3('uAmbTop', o.ambTop).f3('uAmbBot', o.ambBot).f3('uPtPos', o.ptPos).f3('uPtC', o.ptC).f1('uPtK', o.ptK)
        .f3('uRimC', o.rimC).f3('uFogC', o.fogC).f3('uFogSunC', o.fogSunC).f1('uFogD', o.fogD).f1('uMist', o.mist)
        .f1('uTime', o.t).f1('uRibbon', o.ribbon).f1('uHead1', o.head1).f1('uHead2', o.head2);
    }
    function stoneObj(trans, rot, scale, o) {
      var S = P.stone;
      S.f3('uTrans', trans).m3('uRot', rot).f3('uScale', scale).f1('uTaper', o.taper || 0).f1('uSeed', o.seed || 0).f1('uMargin', o.margin || 0)
        .f3('uTint', o.tint).f1('uSoot', o.soot || 0).f1('uBevel', o.bevel || 0.04).f1('uHot', o.hot || 0)
        .f1('uGlyph', o.glyph || 0).f1('uRiseGlow', o.riseGlow || 0);
      gl.drawArrays(gl.TRIANGLES, 0, 36);
    }

    /* ================================================================ */
    /* Slide 0 — 66 CE · Judean limestone horizon & chronological monoliths */
    /* ================================================================ */
    function renderCover(c) {
      var e = c.e, t = c.t, k = easeInOutCubic(e / 2.2);
      var eye = [lerp(-1.4, -2.2, k) + c.mx * 0.4, lerp(9.0, 2.6, k) + c.my * 0.22, lerp(16.5, 10.5, k)];
      var tgt = [lerp(-1.2, -2.1, k) + c.mx * 0.25, lerp(-0.5, 1.35, k) + c.my * 0.1, -20];
      var cam = camera(c, 42, eye, tgt, 0.1, 220);
      var sunL = v3norm([0.62, 0.34, 0.28]);

      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      fullscreen(P.sky);
      P.sky.m4('uInvVP', m4inv(cam.vp)).f3('uSun', sunL).f1('uTime', t);
      drawQuad();
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);

      var head1 = 9 - (e - 0.55) * 24;
      var head2 = 9 - ((t * 13) % 80);
      var ribbon = sstep(0.15, 0.8, e);
      var mist = 0.38 + 0.62 * (1 - sstep(0.4, 2.6, e));
      var common = {
        sunL: sunL, sunC: [2.1, 1.38, 0.78], ambTop: [0.2, 0.13, 0.085], ambBot: [0.08, 0.05, 0.035],
        ptPos: [0, -100, 0], ptC: [0, 0, 0], ptK: 1, rimC: [0.35, 0.2, 0.09],
        fogC: [0.24, 0.13, 0.065], fogSunC: [0.88, 0.52, 0.22], fogD: 0.019, mist: mist, t: t,
        ribbon: 0, head1: head1, head2: head2
      };

      /* terraces descending into the warm void */
      use(P.stone, cubeBuf, [['aPos', 3, 0], ['aNor', 3, 3]], 6);
      stoneScene(cam, common);
      var ident = m3id();
      TERR.forEach(function (tr, i) {
        stoneObj(tr.c, ident, tr.s, { tint: [0.76, 0.62, 0.46], seed: tr.seed * 2.3, bevel: 0.09 });
      });

      /* monoliths rising from the mist */
      common.ribbon = ribbon;
      stoneScene(cam, common);
      var boxes = new Float32Array(36), tops = new Float32Array(9);
      MONO.forEach(function (m, i) {
        var r = easeOutCubic((e - 0.2 - i * 0.12) / 1.6);
        var yOff = -(1 - r) * (m.h + 0.9);
        var tint = [0.86, 0.74, 0.58];
        var glyph = 0.25 + 0.75 * r;
        stoneObj([m.x, yOff + 0.14, m.z], ident, [m.w + 0.36, 0.28, m.d + 0.34], { tint: [0.8, 0.68, 0.53], seed: m.seed + 9, bevel: 0.05 });
        stoneObj([m.x, yOff + 0.28 + m.h / 2, m.z], ident, [m.w, m.h, m.d], { tint: tint, seed: m.seed, bevel: 0.055, glyph: glyph, riseGlow: (1 - r) * 2 });
        stoneObj([m.x, yOff + 0.28 + m.h + 0.12, m.z], ident, [m.w + 0.2, 0.24, m.d + 0.18], { tint: [0.9, 0.78, 0.62], seed: m.seed + 4, bevel: 0.04 });
        boxes[i * 4] = m.x; boxes[i * 4 + 1] = m.z; boxes[i * 4 + 2] = m.w / 2; boxes[i * 4 + 3] = m.d / 2;
        tops[i] = Math.max(0, yOff + 0.28 + m.h + 0.24);
      });

      /* carved floor + meridian ribbon */
      use(P.floor, floorBuf, [['aPos', 3, 0]], 3);
      var F = P.floor;
      F.m4('uVP', cam.vp).f3('uCam', cam.eye).f3('uSunL', sunL).f3('uSunC', common.sunC).f3('uAmbTop', common.ambTop)
        .f3('uFogC', common.fogC).f3('uFogSunC', common.fogSunC).f1('uFogD', common.fogD).f1('uMist', mist)
        .f1('uTime', t).f1('uRibbon', ribbon).f1('uHead1', head1).f1('uHead2', head2);
      gl.uniform4fv(F.u('uBox'), boxes); gl.uniform1fv(F.u('uTop'), tops);
      drawQuad();

      /* volumetric beams + dust */
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      additive();
      fullscreen(P.beam);
      P.beam.f2('uSrc', 1.04, 1.1).f1('uAsp', c.asp).f1('uTime', t).f1('uSafe', c.safe)
        .f1('uI', (0.5 + 0.12 * Math.sin(t * 0.3)) * (0.7 + 0.3 * sstep(0, 1.5, e))).f3('uC', [1.0, 0.7, 0.36]);
      drawQuad();
      gl.enable(gl.DEPTH_TEST);
      particles(c, cam, 0, 0, NDUST, [-4, 0.05, -24], [9, 7, 9], 1, 1.0, 16);
      /* pulse flare where the meridian light is travelling */
      if (head1 > -40 && head1 < 9) {
        var hp = m4project(cam.vp, [pathX(head1), 0.05, head1]);
        if (hp[2] > 0) { gl.disable(gl.DEPTH_TEST); glow(c, hp, 0.16 * ribbon, 0.05, [1, 0.7, 0.3], 0, 0, 0.25 * ribbon); }
      }
    }

    /* ================================================================ */
    /* Slide 1 — 70 CE · the Arch of Titus relief, Temple stones breaking */
    /* ================================================================ */
    function renderTitus(c) {
      var e = c.e, t = c.t;
      var cam = camera(c, 38, [c.mx * 0.25, 0.1 + c.my * 0.15, 6.2], [0, 0, 0], 0.1, 60);
      var rotY = -0.14 + clamp(c.ox, -1, 1) * 0.436 + Math.sin(t * 0.23) * 0.05;
      var rotX = clamp(c.oy, -1, 1) * 0.436 + Math.sin(t * 0.19) * 0.03;
      var G = m3mul(m3rotY(rotY), m3rotX(rotX));
      var emerge = easeOutCubic(e / 1.6);
      var GT = [1.45, 0.02, lerp(-1.2, 0, emerge)];
      var ta = t * 0.55;
      var torchLocal = [Math.cos(ta) * 2.25, 0.4 + 1.25 * Math.sin(ta * 0.63), 0.8 + 0.3 * Math.sin(ta * 1.3)];
      var torch = v3add(GT, m3vec(G, torchLocal));
      var flick = 1 + 0.16 * Math.sin(t * 13.1) * Math.sin(t * 7.7 + 1.3) + 0.08 * Math.sin(t * 23.3);
      var torchI = (0.3 + 0.7 * sstep(0, 1.2, e)) * flick * 3.4;
      var torchC = [torchI, torchI * 0.68, torchI * 0.4];
      var boom = e < 0.25 ? sstep(0, 0.25, e) : Math.exp(-(e - 0.25) * 2.2);
      var lit = 0.35 + 0.65 * sstep(0, 1.0, e);

      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      fullscreen(P.bg2);
      P.bg2.f1('uAsp', c.asp).f1('uTime', t).f1('uE', boom * 1.1);
      drawQuad();
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);

      var S = ensureSlab(), tex = getTitusTex();
      if (S && tex) {
        /* fractured thickness shells (visible as the slab tilts) */
        use(P.shell, shellBuf, [['aUv', 2, 0]], 2);
        P.shell.m4('uVP', cam.vp).m3('uRot', G).f3('uTrans', GT).f2('uSize', SLAB_W, SLAB_H)
          .f3('uCam', cam.eye).f3('uPtPos', torch).f3('uPtC', torchC).f1('uLit', lit);
        for (var sh = 1; sh <= 16; sh++) { P.shell.f1('uZ', -0.012 * sh); drawQuad(); }
        /* relief */
        use(P.slab, S.vb, [['aPos', 3, 0], ['aUv', 2, 3], ['aNor', 3, 5], ['aAo', 1, 8]], 9, S.ib);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
        P.slab.m4('uVP', cam.vp).m3('uRot', G).f3('uTrans', GT).f1('uDepth', 0.35 + 0.65 * emerge)
          .i1('uTex', 0).f3('uCam', cam.eye).f3('uPtPos', torch).f3('uPtC', torchC)
          .f1('uFlash', boom * 0.5).f1('uBump', 1.0).f1('uLit', lit);
        gl.drawElements(gl.TRIANGLES, S.count, gl.UNSIGNED_SHORT, 0);
      }

      /* Temple ashlars & voussoirs */
      gl.enable(gl.CULL_FACE);
      use(P.stone, cubeBuf, [['aPos', 3, 0], ['aNor', 3, 3]], 6);
      stoneScene(cam, {
        sunL: v3norm([-0.6, 0.7, 0.55]), sunC: [0.16, 0.17, 0.22], ambTop: [0.05, 0.045, 0.05], ambBot: [0.22, 0.08, 0.025],
        ptPos: torch, ptC: torchC, ptK: 0.1, rimC: [0.35, 0.14, 0.04], fogC: [0.05, 0.025, 0.018], fogSunC: [0.05, 0.025, 0.018],
        fogD: 0.02, mist: 0, t: t, ribbon: 0, head1: 0, head2: 0
      });
      BLOCKS.forEach(function (b) {
        var s = Math.max(0, e - 0.22 - b.delay);
        var kx = 1 - Math.exp(-1.25 * s);
        var bob = [Math.sin(t * 0.31 + b.ph) * 0.05, Math.cos(t * 0.27 + b.ph) * 0.06, Math.sin(t * 0.23 + b.ph * 2) * 0.04];
        var local = v3add(v3add(b.home, v3scale(b.dir, b.dist * kx + 0.05 * s)), v3scale(bob, sstep(0, 2, s)));
        var R = m3mul(m3axis(b.axis, b.spin * kx + b.drift * s), b.rot0);
        var pos = v3add(GT, m3vec(G, local));
        var hot = (e < 0.22 ? sstep(0, 0.22, e) : Math.exp(-(e - 0.22) * 1.3)) * 0.9;
        stoneObj(pos, m3mul(G, R), b.size, { tint: [0.82, 0.71, 0.55], seed: b.seed, soot: 0.45, bevel: 0.035, taper: b.taper, hot: hot, margin: b.kind === 0 ? 0.03 : 0.042 });
      });
      gl.disable(gl.CULL_FACE);

      /* embers + ash */
      gl.depthMask(false);
      additive();
      particles(c, cam, 1, NDUST, NEMB, [-2.4, -2.8, -1.6], [5.2, 3.6, 2.6], 1.25, 1, 13);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      particles(c, cam, 2, NDUST + NEMB, NASH, [-2.4, -2.8, -1.2], [5.2, 3.6, 2.4], 0.8, 1, 10);
      additive();
      gl.disable(gl.DEPTH_TEST);
      var tp = m4project(cam.vp, torch);
      if (tp[2] > 0) glow(c, tp, 0.05 * flick * lit, 0.06, [1, 0.55, 0.2], 0, 0, 0);
      if (boom > 0.01) {
        var cp = m4project(cam.vp, GT);
        glow(c, cp, 0.0, 0.16, [1, 0.6, 0.28], e * 0.9, 0.35 * boom, 0);
      }
    }

    /* ================================================================ */
    /* Slide 2 — 132–135 CE · Bar Kokhba bronze, struck in the forge     */
    /* ================================================================ */
    function renderCoins(c) {
      var e = c.e, t = c.t;
      var cam = camera(c, 35, [c.mx * 0.3, c.my * 0.2, 9.0], [0, 0, 0], 0.1, 60);
      var CC = [1.85, 0.05, 0];
      var Gc = m3mul(m3rotY(Math.sin(t * 0.1) * 0.15 + clamp(c.ox, -1, 1) * 1.2), m3rotX(clamp(c.oy, -1, 1) * 0.6));
      var strikeLocal = [0, 0, 0.6];
      var strike = v3add(CC, m3vec(Gc, strikeLocal));
      var sp = m4project(cam.vp, strike);
      var flash = Math.exp(-e * 6.5);
      var lit = 0.55 + 0.45 * sstep(0, 0.6, e);

      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      fullscreen(P.bg3);
      P.bg3.f1('uAsp', c.asp).f1('uTime', t).f1('uE', flash * 0.8).f2('uStrike', sp[0], sp[1]);
      drawQuad();
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);

      var A = ensureCoins();
      if (A) {
        use(P.coin, coinVB, [['aPos', 3, 0], ['aNor', 3, 3], ['aPart', 1, 6]], 7, coinIB);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.alb);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, A.nrm);
        var forgeI = 9 * (0.85 + 0.1 * Math.sin(t * 1.7) + 0.05 * Math.sin(t * 5.3));
        P.coin.m4('uVP', cam.vp).i1('uAlb', 0).i1('uNrm', 1).f3('uCam', cam.eye)
          .f3('uKeyL', v3norm([-0.55, 0.62, 0.6])).f3('uKeyC', [2.3, 2.05, 1.75])
          .f3('uRimL', v3norm([0.4, 0.35, -0.85])).f3('uRimC', [0.55, 0.62, 0.8])
          .f3('uForgePos', [5.2, -2.8, 2.2]).f3('uForgeC', [forgeI, forgeI * 0.42, forgeI * 0.12])
          .f3('uFlashPos', strike).f1('uFlash', 14 * flash).f1('uLit', lit);
        COINS.forEach(function (co, i) {
          var s = Math.max(0, e - 0.03 - i * 0.025);
          var b = easeOutBack(s / 1.15);
          var local = [lerp(strikeLocal[0], co.home[0], b), lerp(strikeLocal[1], co.home[1], b), lerp(strikeLocal[2], co.home[2], b)];
          var bob = [Math.sin(t * 0.4 + i) * 0.06, Math.cos(t * 0.33 + i * 1.7) * 0.08, 0];
          local = v3add(local, v3scale(bob, sstep(0.8, 2.0, e)));
          var sc = co.scale * (0.12 + 0.88 * easeOutCubic(s / 0.45));
          var spinA = co.spin * Math.exp(-2.3 * s);
          var cont = co.hero ? 0.5 * Math.sin(t * 0.32) : co.w * t;
          var Rb = m3mul(m3rotY(co.base[1]), m3mul(m3rotX(co.base[0]), m3rotZ(co.base[2])));
          var R = m3mul(Rb, m3axis(co.axis, spinA + cont));
          var pos = v3add(CC, m3vec(Gc, local));
          var cf = CELLS[co.front], cb = CELLS[co.back];
          P.coin.m3('uRot', m3mul(Gc, R)).f3('uTrans', pos).f1('uScale', sc).f1('uSeed', i * 1.37 + 0.4)
            .f2('uCellF', cf[0], cf[1]).f2('uCellB', cb[0], cb[1]);
          gl.drawElements(gl.TRIANGLES, coinCount, gl.UNSIGNED_SHORT, 0);
        });
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
      }

      gl.depthMask(false);
      additive();
      if (e < 2.0) {
        use(P.spark, sparkVB, [['aS', 4, 0], ['aC', 2, 4]], 6, sparkIB);
        P.spark.m4('uVP', cam.vp).f3('uO', strike).f1('uTau', e).f1('uPx', c.px).f2('uRes', c.W, c.H);
        gl.drawElements(gl.TRIANGLES, NSPARK * 6, gl.UNSIGNED_SHORT, 0);
      }
      particles(c, cam, 1, NDUST + NEMB + NASH, NEMB3, [-0.6, -3.2, -2.5], [5.4, 3.2, 2.0], 0.7, sstep(0.3, 1.5, e) * 0.85, 14);
      gl.disable(gl.DEPTH_TEST);
      if (flash > 0.004) glow(c, sp, 1.6 * flash, 0.07, [1, 0.78, 0.45], e * 1.3, 0.5 * flash, 1.4 * flash);
    }

    function drawOverlay(c) {
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.enable(gl.BLEND); gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      fullscreen(P.over);
      P.over.f1('uSafe', c.safe).f1('uAlpha', c.alpha).f1('uAsp', c.asp);
      drawQuad();
    }

    var api = {
      errors: errors,
      version: '1.0.0',
      render: function (slideIndex, t, enterT, state) {
        if (disposed || gl.isContextLost()) return;
        state = state || {};
        var W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
        resetState(W, H);
        var c = {
          t: t || 0, e: Math.max(0, enterT || 0), W: W, H: H, asp: W / Math.max(H, 1),
          mx: clamp(state.mouseX || 0, -1, 1), my: clamp(state.mouseY || 0, -1, 1),
          ox: clamp(state.orbitX || 0, -1, 1), oy: clamp(state.orbitY || 0, -1, 1),
          alpha: state.alpha == null ? 1 : sat(state.alpha), safe: state.safeLeft == null ? 0.44 : state.safeLeft,
          px: H / 800
        };
        try {
          if (slideIndex === 0) renderCover(c);
          else if (slideIndex === 1) renderTitus(c);
          else if (slideIndex === 2) renderCoins(c);
        } catch (err) {
          if (errors.length < 50) errors.push('render ' + slideIndex + ': ' + (err && err.message || err));
        }
        drawOverlay(c);
        restoreState();
      },
      hitTest: function () { return -1; },
      prepare: function () { ensureSlab(); ensureCoins(); getTitusTex(); return !!(slab && coins); },
      debug: function () {
        ensureCoins();
        return { coinSources: COIN_SRC, coinInset: COIN_INSET, atlas: coins && coins.canvas, errors: errors.slice() };
      },
      dispose: function () {
        if (disposed) return; disposed = true;
        ownBuffers.forEach(function (b) { gl.deleteBuffer(b); });
        ownTextures.forEach(function (t) { gl.deleteTexture(t); });
        programs.forEach(function (p) { gl.deleteProgram(p); });
        ownBuffers = []; ownTextures = []; programs = []; slab = null; coins = null; titusTex = null;
      }
    };
    return api;
  }

  window.HOC_LIVING_ANCIENT = { create: create, coinSources: COIN_SRC, version: '1.0.0' };
})();
