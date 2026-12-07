/*
 * medieval-scenes.js — "A History of Conflict: Living History" · Module 2 (slides 4, 5, 6)
 * ---------------------------------------------------------------------------------------------
 * Plain WebGL1 / GLSL ES 1.00. No libraries, no network.
 *
 *   window.HOC_LIVING_MEDIEVAL.create(gl, assets, shared) -> {
 *     render(slideIndex, t, enterT, state),   // slideIndex 3 | 4 | 5 ; returns true if it drew
 *     hitTest(slideIndex, normX, normY),      // always -1
 *     dispose(),
 *     errors                                  // non-fatal messages
 *   }
 *
 *   shared.textures[2|3|4]  WebGLTexture (UNPACK_FLIP_Y_WEBGL=false => v=0 is the TOP row)
 *   shared.images[2|3|4]    HTMLImageElement (used once, on the CPU, for Granada's depth relief)
 *   state = { width, height, dpr, mouseX, mouseY, orbitX, orbitY, alpha, safeLeft }
 *           mouseX/Y and orbitX/Y are expected in -1..1 (0 = centre). alpha 0..1 fades the whole slide.
 *
 * Compositing contract: render() never clears colour. It clears DEPTH, paints an opaque
 * full-screen backdrop with blend alpha = state.alpha, then everything else on top, and finishes
 * with a left-hand "text veil" so x < safeLeft stays dark. Destination alpha is preserved (1.0).
 *
 * Slide 4 (idx 3)  c. 750   Umayyad map as a curved aerial globe-segment over night water,
 *                           conquest wave from Medina, living sea, 5 trade/culture arcs.
 * Slide 5 (idx 4)  1099/1187 Murray's 1862 Map of the Crusades as a billowing parchment war-table,
 *                           two-act arc choreography into Jerusalem, counter-rotating armillary.
 * Slide 6 (idx 5)  1492     Pradilla's Surrender of Granada as a frameless 2.5D relief diorama,
 *                           dusk god-rays, Sierra mist, 65 drifting 8-point zellige stars.
 */
(function (root) {
  'use strict';

  var PI = Math.PI, TAU = Math.PI * 2;

  /* ---------------------------------------------------------------- measured map coordinates
   * u: 0 = left edge → 1 = right edge, v: 0 = top edge → 1 = bottom edge of the real image.
   * Measured from city dots on 3–4× zoomed crops with a 0.01 grid overlay. */
  var UMAYYAD = {                       // 04-umayyad-map.webp, 1280×694
    mecca:     [0.590, 0.770],
    medina:    [0.590, 0.674],
    damascus:  [0.537, 0.437],
    jerusalem: [0.521, 0.487],
    cairo:     [0.472, 0.537],          // "Fustat" (Cairo's precursor) dot
    cordoba:   [0.052, 0.182],
    samarkand: [0.874, 0.132]
  };
  var CRUSADES = {                      // 05-crusades-map.webp, 1120×702 (John Murray, 1862)
    clermont:       [0.310, 0.305],     // France — Council of Clermont, 1095
    cologne:        [0.379, 0.142],     // Germany — where the map's red 1st-Crusade route starts
    venice:         [0.454, 0.345],
    constantinople: [0.743, 0.462],
    jerusalem:      [0.876, 0.748],
    damascus:       [0.884, 0.686],
    cairo:          [0.805, 0.834]
  };

  /* ---------------------------------------------------------------- math */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function easeOut3(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function easeInOut(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mulv(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function mix3(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }

  function mI() { var o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; }
  function mMul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  // perspective with an off-axis lens shift: the look-at target lands at NDC (sx, sy)
  function mPersp(fovy, asp, n, f, sx, sy) {
    var t = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[8] = -sx; o[9] = -sy;
    o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function mLookAt(e, c, up) {
    var z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x), o = new Float32Array(16);
    o[0] = x[0]; o[4] = x[1]; o[8] = x[2];
    o[1] = y[0]; o[5] = y[1]; o[9] = y[2];
    o[2] = z[0]; o[6] = z[1]; o[10] = z[2];
    o[12] = -dot(x, e); o[13] = -dot(y, e); o[14] = -dot(z, e); o[15] = 1;
    return o;
  }
  function mInv(m) {
    var a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7],
      a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10,
      b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12,
      b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30,
      b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return mI();
    det = 1 / det;
    var o = new Float32Array(16);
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
  function fitDist(objW, objH, fracW, fracH, fovy, asp) {
    var ty = Math.tan(fovy / 2), tx = ty * asp;
    return Math.max(objW / (2 * fracW * tx), objH / (2 * fracH * ty));
  }
  function makeCam(target, yaw, pitch, dist, fovy, asp, cx, cy) {
    var cp = Math.cos(pitch);
    var eye = [target[0] + dist * Math.sin(yaw) * cp, target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(yaw) * cp];
    var view = mLookAt(eye, target, [0, 1, 0]);
    var proj = mPersp(fovy, asp, 0.1, 400, 2 * cx - 1, 1 - 2 * cy);
    var vp = mMul(proj, view);
    return { eye: eye, vp: vp, inv: mInv(vp), right: [view[0], view[4], view[8]], up: [view[1], view[5], view[9]] };
  }
  function mulberry(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------------------------------------------------------------- GLSL */
  var FS_HEAD = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  var NOISE = [
    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);',
    '  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x),u.y);}',
    'float fbm(vec2 p){float a=0.5,s=0.0;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+vec2(17.1,9.2);a*=0.5;}return s;}'
  ].join('\n') + '\n';
  var AAFETCH = 'vec3 aa(sampler2D t,vec2 uv,vec2 px){return 0.25*(texture2D(t,uv+px*vec2(0.6,0.6)).rgb+texture2D(t,uv+px*vec2(-0.6,0.6)).rgb+texture2D(t,uv+px*vec2(0.6,-0.6)).rgb+texture2D(t,uv+px*vec2(-0.6,-0.6)).rgb);}\n';
  var COMMON_U = 'uniform vec2 uRes;\nuniform float uSafe;\nuniform float uAlpha;\nuniform float uTime;\n';
  var LEFTFADE = 'float leftFade(float lo){float x=gl_FragCoord.x/uRes.x;return mix(lo,1.0,smoothstep(uSafe-0.14,uSafe+0.04,x));}\n';

  var VS_FULL = 'attribute vec2 aPos;varying vec2 vNDC;void main(){vNDC=aPos;gl_Position=vec4(aPos,0.0,1.0);}';

  // Night water + sky, ray-cast per pixel (slides 4 & 5)
  var FS_WATER = FS_HEAD + COMMON_U + NOISE + [
    'uniform mat4 uInvVP;uniform vec3 uEye;uniform float uWaterY,uGlow;',
    'uniform vec3 uMoon,uDeep,uFog,uGlowCol;uniform vec2 uGlowR;varying vec2 vNDC;',
    'float wave(vec2 q){return noise(q*0.9+vec2(uTime*0.22,uTime*0.08))+0.5*noise(q*2.1-vec2(uTime*0.16,-uTime*0.2))+0.2*noise(q*4.3+uTime*0.35);}',
    'vec3 sky(vec3 d,float stars){',
    '  float h=clamp(d.y,0.0,1.0);vec3 c=mix(uFog*1.7,uDeep*0.55,pow(h,0.45));',
    '  vec2 sp=vec2(atan(d.x,-d.z)*60.0,asin(clamp(d.y,-1.0,1.0))*60.0);vec2 id=floor(sp);float s=hash(id);',
    '  float tw=0.55+0.45*sin(uTime*1.7+s*60.0);',
    '  c+=vec3(0.85,0.9,1.0)*step(0.975,s)*smoothstep(0.32,0.0,length(fract(sp)-0.5))*tw*1.4*stars;',
    '  float m=max(dot(d,uMoon),0.0);',
    '  c+=vec3(0.9,0.93,1.0)*smoothstep(0.9993,0.9996,m)*3.0+vec3(0.25,0.32,0.5)*pow(m,24.0)*0.4;',
    '  return c;}',
    'void main(){',
    '  vec4 p=uInvVP*vec4(vNDC,1.0,1.0);vec3 rd=normalize(p.xyz/p.w-uEye);vec3 col;',
    '  if(rd.y<-0.002){',
    '    float tt=(uWaterY-uEye.y)/rd.y;vec3 wp=uEye+rd*tt;vec2 q=wp.xz;',
    '    float e=0.05;float h0=wave(q),hx=wave(q+vec2(e,0.0)),hz=wave(q+vec2(0.0,e));',
    '    vec3 n=normalize(vec3(-(hx-h0)/e*0.075,1.0,-(hz-h0)/e*0.075));',
    '    vec3 r=reflect(rd,n);r.y=abs(r.y);',
    '    float fres=0.03+0.97*pow(1.0-max(dot(-rd,n),0.0),5.0);',
    '    float body=fbm(q*0.35+vec2(uTime*0.03,0.0));',
    '    col=uDeep*(1.1+0.9*h0+0.8*body)+sky(r,0.0)*fres*0.8;',
    '    float g=max(dot(r,uMoon),0.0);',
    '    float path=pow(g,10.0);',
    '    col+=vec3(0.30,0.36,0.52)*path*(0.25+0.75*h0)*0.55;',
    '    col+=vec3(0.85,0.9,1.0)*(pow(g,700.0)*2.2+pow(g,80.0)*0.30)*smoothstep(0.55,0.95,noise(q*3.0+uTime*0.4));',
    '    vec2 mq=wp.xz/uGlowR;float under=exp(-dot(mq,mq));',
    '    col+=uGlowCol*under*uGlow*(0.35+0.65*pow(clamp(0.5+(hx-h0)/e*0.25,0.0,1.0),3.0));',
    '    col=mix(col,uFog,1.0-exp(-tt*0.022));',
    '  } else { col=sky(rd,1.0); }',
    '  col+=(hash(gl_FragCoord.xy+fract(uTime)*91.0)-0.5)*0.012;',
    '  gl_FragColor=vec4(col,uAlpha);}'
  ].join('\n');

  // Granada dusk sky, Sierra Nevada ridges, horizon mist (slide 6)
  var FS_DUSK = FS_HEAD + COMMON_U + NOISE + [
    'uniform mat4 uInvVP;uniform vec3 uEye;uniform vec3 uSunDir;varying vec2 vNDC;',
    'void main(){',
    '  vec4 p=uInvVP*vec4(vNDC,1.0,1.0);vec3 rd=normalize(p.xyz/p.w-uEye);',
    '  float el=rd.y;float az=atan(rd.x,-rd.z);',
    '  vec3 zen=vec3(0.05,0.035,0.065),mid=vec3(0.24,0.12,0.09),hor=vec3(0.70,0.38,0.16);',
    '  vec3 c=mix(hor,mid,smoothstep(0.0,0.16,el));c=mix(c,zen,smoothstep(0.12,0.6,el));',
    '  float s=max(dot(rd,uSunDir),0.0);',
    '  c+=vec3(1.0,0.62,0.25)*(pow(s,14.0)*0.22+pow(s,120.0)*0.40)+vec3(1.0,0.9,0.7)*smoothstep(0.99985,0.99993,s)*0.9;',
    '  float cl=fbm(vec2(az*2.5+uTime*0.006,el*14.0));',
    '  c=mix(c,c*0.72+vec3(0.6,0.28,0.15)*pow(s,2.0)*0.6,smoothstep(0.55,0.8,cl)*smoothstep(0.02,0.1,el)*0.7);',
    '  float r1=0.03+0.06*fbm(vec2(az*6.0,3.1))+0.010*noise(vec2(az*34.0,1.0));',
    '  float r2=0.012+0.032*fbm(vec2(az*9.0+5.0,7.7))+0.006*noise(vec2(az*50.0,4.0));',
    '  float m1=1.0-smoothstep(r1-0.002,r1+0.002,el);',
    '  float snow=smoothstep(r1-0.02,r1-0.004,el);',
    '  vec3 mc=mix(vec3(0.34,0.20,0.22),vec3(0.86,0.60,0.50),snow*0.6);mc=mix(mc,hor*0.85,0.45);',
    '  c=mix(c,mc,m1*0.92);',
    '  float m2=1.0-smoothstep(r2-0.002,r2+0.002,el);',
    '  c=mix(c,vec3(0.20,0.11,0.10)+hor*0.18,m2);',
    '  c=mix(c,mix(vec3(0.30,0.16,0.08),vec3(0.06,0.035,0.025),smoothstep(0.0,-0.35,el)),1.0-smoothstep(-0.003,0.003,el));',
    '  float mist=exp(-abs(el-0.015)*28.0)*(0.5+0.6*fbm(vec2(az*4.0-uTime*0.02,el*20.0)));',
    '  c+=vec3(0.95,0.6,0.35)*mist*0.22;',
    '  c+=(hash(gl_FragCoord.xy+fract(uTime)*91.0)-0.5)*0.012;',
    '  gl_FragColor=vec4(c,uAlpha);}'
  ].join('\n');

  // Left-hand text veil + soft frame vignette
  var FS_VEIL = FS_HEAD + COMMON_U + [
    'uniform vec3 uCol;uniform float uLeft,uVig;',
    'void main(){vec2 uv=gl_FragCoord.xy/uRes;',
    '  float left=1.0-smoothstep(uSafe-0.20,uSafe+0.03,uv.x);',
    '  vec2 d=(uv-vec2(0.66,0.5))*vec2(1.2,1.5);float vig=smoothstep(0.5,1.2,length(d));',
    '  float a=clamp(left*uLeft+vig*uVig,0.0,0.94);',
    '  gl_FragColor=vec4(uCol,a*uAlpha);}'
  ].join('\n');

  // Slide 4: curved aerial globe-segment carrying the Umayyad map
  var VS_DOME = [
    'attribute vec2 aUV;uniform mat4 uVP;uniform vec2 uSize,uCurv;uniform float uLift;',
    'varying vec2 vUV;varying vec3 vPos,vN;',
    'void main(){vec2 xz=(aUV-0.5)*uSize;float y=-(xz.x*xz.x*uCurv.x+xz.y*xz.y*uCurv.y)+uLift;',
    '  vPos=vec3(xz.x,y,xz.y);vN=normalize(vec3(2.0*xz.x*uCurv.x,1.0,2.0*xz.y*uCurv.y));vUV=aUV;',
    '  gl_Position=uVP*vec4(vPos,1.0);}'
  ].join('\n');
  var FS_DOME = FS_HEAD + COMMON_U + NOISE + AAFETCH + [
    'uniform vec2 uTexel;uniform sampler2D uTex;uniform float uWaveR,uFront,uFade;uniform vec2 uOrigin,uEll;uniform vec4 uCity[7];',
    'uniform vec3 uEye,uMoon;varying vec2 vUV;varying vec3 vPos,vN;',
    'void main(){',
    '  vec2 asp=vec2(1.8444,1.0);',
    '  float inside=smoothstep(0.0,0.06,min(min(vUV.x,1.0-vUV.x),min(vUV.y,1.0-vUV.y))+(fbm(vUV*vec2(11.0,7.0)+3.0)-0.5)*0.05);',
    '  vec3 tex0=aa(uTex,clamp(vUV,0.001,0.999),uTexel);vec3 c=tex0;',
    '  float sea=smoothstep(1.03,1.10,c.b/max(c.r,0.02))*smoothstep(0.52,0.60,c.b)*smoothstep(0.72,0.80,c.g);',
    '  float green=smoothstep(0.035,0.08,c.g-max(c.r,c.b));',
    // conquest wave from Medina, ragged frontier
    '  float nz=fbm(vUV*vec2(9.0,5.0));',
    '  float dist=length((vUV-uOrigin)*asp)+(nz-0.5)*0.09;',
    '  float passed=1.0-smoothstep(uWaveR-0.05,uWaveR+0.01,dist);',
    '  float front=exp(-pow((dist-uWaveR)/0.03,2.0))*uFront;',
    '  float trail=exp(-max(uWaveR-dist,0.0)*9.0)*passed*uFront;',
    '  vec3 gray=vec3(dot(c,vec3(0.3,0.59,0.11)));',
    '  vec3 muted=mix(gray*vec3(0.92,0.9,0.86),c,0.12)*0.58;',
    '  c=mix(c,mix(muted,c*vec3(0.96,1.0,0.86),passed),green);',
    '  float sh=fbm(vUV*vec2(26.0,14.0)+vec2(uTime*0.12,-uTime*0.07));',
    '  c+=vec3(1.0,0.74,0.30)*green*passed*(0.03+0.16*pow(sh,3.0));',
    '  c+=vec3(1.0,0.62,0.18)*(front*1.5+trail*0.45)*(0.35+0.65*green)*(1.0-sea*0.5);',
    // living Mediterranean water inside the map's seas
    '  vec3 N=normalize(vN);vec3 V=normalize(uEye-vPos);',
    '  vec2 wq=vUV*asp*38.0;',
    '  float w1=noise(wq+vec2(uTime*0.6,uTime*0.25));float w2=noise(wq*1.9-vec2(uTime*0.4,-uTime*0.5));',
    '  float rip=w1*0.6+w2*0.4;',
    '  vec3 water=mix(c,vec3(0.10,0.30,0.52),0.46)*(0.86+0.24*rip);',
    '  vec3 Nw=normalize(N+vec3(w1-0.5,0.0,w2-0.5)*0.5);',
    '  float sp=pow(max(dot(reflect(-uMoon,Nw),V),0.0),50.0);',
    '  float gl=pow(clamp(rip,0.0,1.0),7.0)*(0.6+0.4*sin(uTime*3.0+vUV.x*80.0));',
    '  water+=vec3(1.0,0.84,0.50)*gl*0.6+vec3(0.80,0.90,1.0)*sp*0.55;',
    '  c=mix(c,water,sea);',
    // relief lighting + night grade
    '  float paper=(1.0-green)*(1.0-sea)*smoothstep(0.80,0.92,dot(tex0,vec3(0.333)))*(1.0-smoothstep(0.06,0.14,max(tex0.r,max(tex0.g,tex0.b))-min(tex0.r,min(tex0.g,tex0.b))));',
    '  c=mix(c,c*vec3(0.80,0.72,0.58),paper);',
    '  c*=(0.74+0.26*max(dot(N,normalize(vec3(-0.3,1.0,0.25))),0.0))*mix(0.55,1.0,pow(N.y,8.0));',
    '  c=pow(max(c,0.0),vec3(1.18))*0.86;',
    // city rings on the surface
    '  for(int i=0;i<7;i++){vec4 ci=uCity[i];float r=length((vUV-ci.xy)*asp);',
    '    float ph=fract(uTime*0.45+float(i)*0.17);',
    '    float ring=exp(-pow((r-ph*0.06)/0.0035,2.0))*(1.0-ph);',
    '    float halo=exp(-r*r*2500.0);',
    '    c+=vec3(1.0,0.80,0.42)*(ring*0.9+halo*0.55)*ci.z;}',
    // outside the image: deep water
        '  vec2 eq=max(abs(vPos.xz)/uEll,vec2(1e-4));',
    '  float e=pow(pow(eq.x,4.0)+pow(eq.y,4.0),0.25)+(fbm(vUV*vec2(6.0,3.5)+uTime*0.03)-0.5)*0.11;',
    '  c=mix(c,vec3(0.05,0.12,0.22),smoothstep(0.66,0.98,e)*0.55);',
    // superellipse atmospheric fade into the night sea
    '  float a=inside*(1.0-smoothstep(0.80,1.0,e))*uFade;',
    '  if(a<0.004)discard;',
    '  gl_FragColor=vec4(c,a*uAlpha);}'
  ].join('\n');

  // Slide 5: billowing parchment war-table
  var VS_CLOTH = [
    'attribute vec2 aUV;uniform mat4 uVP;uniform vec2 uSize;uniform float uTime,uDrop;',
    'varying vec2 vUV;varying vec3 vP,vN;',
    'float hgt(vec2 uv){vec2 xz=(uv-0.5)*uSize;vec2 q=abs(uv-0.5)*2.0;',
    '  float curl=0.30*pow(q.x,4.0)+0.22*pow(q.y,4.0)+0.25*pow(q.x*q.y,3.0);',
    '  return 0.13*sin(xz.x*0.55+uTime*0.8)*cos(xz.y*0.7-uTime*0.55)+0.05*sin(xz.x*1.25-xz.y*0.9+uTime*1.3)+curl;}',
    'void main(){float h=hgt(aUV);float hx=hgt(aUV+vec2(0.01,0.0));float hz=hgt(aUV+vec2(0.0,0.01));',
    '  vP=vec3((aUV.x-0.5)*uSize.x,h+uDrop,(aUV.y-0.5)*uSize.y);',
    '  vN=normalize(vec3(-(hx-h)/(0.01*uSize.x),1.0,-(hz-h)/(0.01*uSize.y)));vUV=aUV;',
    '  gl_Position=uVP*vec4(vP,1.0);}'
  ].join('\n');
  var FS_CLOTH = FS_HEAD + COMMON_U + NOISE + AAFETCH + [
    'uniform vec2 uTexel;uniform sampler2D uTex;uniform float uFade;uniform vec3 uEye,uL1,uL2,uL3,uC1,uC2,uC3;',
    'uniform vec2 uJer;uniform vec4 uRing[6];uniform vec4 uJerCol;varying vec2 vUV;varying vec3 vP,vN;',
    'void main(){',
    '  vec3 tex=aa(uTex,vUV,uTexel);',
    '  vec3 N=normalize(vN);if(!gl_FrontFacing)N=-N;vec3 V=normalize(uEye-vP);',
    '  vec3 l1=uL1-vP;float d1=length(l1);l1/=d1;vec3 l2=uL2-vP;float d2=length(l2);l2/=d2;',
    '  vec3 l3=uL3-vP;float d3=length(l3);l3/=d3;',
    '  float a1=1.0/(1.0+0.03*d1*d1),a2=1.0/(1.0+0.03*d2*d2),a3=1.0/(1.0+2.2*d3*d3);',
    '  vec3 light=vec3(0.36,0.31,0.27)+uC1*max(dot(N,l1),0.0)*a1*1.10+uC2*max(dot(N,l2),0.0)*a2*0.85+uC3*max(dot(N,l3),0.0)*a3*1.1;',
    '  float sp=pow(max(dot(N,normalize(l1+V)),0.0),30.0)*a1+pow(max(dot(N,normalize(l2+V)),0.0),30.0)*a2;',
    '  vec3 tc=pow(tex,vec3(1.35));',
    '  vec3 c=mix(tc,tc*vec3(1.0,0.90,0.76),0.4)*light*1.12+vec3(1.0,0.8,0.55)*sp*0.06;',
    '  c*=0.90+0.18*fbm(vUV*vec2(7.0,4.5));',
    '  vec2 q=max(abs(vUV-0.5)*2.0,vec2(1e-4));',
    '  float ed=pow(pow(q.x,5.0)+pow(q.y,5.0),0.2)+(fbm(vUV*vec2(12.0,8.0))-0.5)*0.10;',
    '  c=mix(c,vec3(0.10,0.05,0.025),smoothstep(0.78,0.96,ed));',
    '  c+=vec3(1.0,0.45,0.10)*exp(-pow((ed-0.962)/0.010,2.0))*0.10*(0.7+0.3*sin(uTime*3.0+vUV.x*30.0));',
    '  float a=1.0-smoothstep(0.955,0.99,ed);',
    '  vec2 asp=vec2(1.5954,1.0);float rj=length((vUV-uJer)*asp);',
    '  for(int i=0;i<6;i++){vec4 R=uRing[i];',
    '    float on=step(0.0,R.x)*step(R.x,2.4);float rad=R.x*0.11;float w=0.006+R.x*0.004;',
    '    c+=R.yzw*exp(-pow((rj-rad)/w,2.0))*(1.0-R.x/2.4)*1.5*on;}',
    '  float ph=fract(uTime*0.5);',
    '  c+=uJerCol.rgb*uJerCol.a*(exp(-pow((rj-ph*0.05)/0.004,2.0))*(1.0-ph)*0.9+exp(-rj*rj*1800.0)*0.75);',
    '  if(a<0.004)discard;',
    '  gl_FragColor=vec4(c,a*uAlpha*uFade);}'
  ].join('\n');

  // Slide 6: curved 2.5D relief canvas
  var VS_RELIEF = [
    'attribute vec2 aUV;attribute float aDepth;uniform mat4 uVP;uniform vec2 uSize;uniform float uR,uAmp;',
    'varying vec2 vUV;varying vec3 vP,vN;',
    'void main(){float x=(aUV.x-0.5)*uSize.x;float y=(0.5-aUV.y)*uSize.y;float z=-x*x/(2.0*uR)+aDepth*uAmp;',
    '  vP=vec3(x,y,z);vN=normalize(vec3(x/uR,0.0,1.0));vUV=aUV;gl_Position=uVP*vec4(vP,1.0);}'
  ].join('\n');
  var FS_RELIEF = FS_HEAD + COMMON_U + NOISE + AAFETCH + [
    'uniform sampler2D uTex;uniform vec2 uTexel;uniform vec3 uSun,uEye;uniform float uFade;',
    'varying vec2 vUV;varying vec3 vP,vN;',
    'float L(vec2 uv){return dot(texture2D(uTex,uv).rgb,vec3(0.299,0.587,0.114));}',
    'void main(){',
    '  vec3 c=aa(uTex,vUV,uTexel);vec2 o=uTexel*2.2;',
    '  float tl=L(vUV+vec2(-o.x,-o.y)),tc=L(vUV+vec2(0.0,-o.y)),tr=L(vUV+vec2(o.x,-o.y));',
    '  float ml=L(vUV+vec2(-o.x,0.0)),mr=L(vUV+vec2(o.x,0.0));',
    '  float bl=L(vUV+vec2(-o.x,o.y)),bc=L(vUV+vec2(0.0,o.y)),br=L(vUV+vec2(o.x,o.y));',
    '  float gx=(tr+2.0*mr+br)-(tl+2.0*ml+bl);float gy=(bl+2.0*bc+br)-(tl+2.0*tc+tr);',
    '  float gm=length(vec2(gx,gy));float brush=smoothstep(0.18,0.45,gm)*smoothstep(0.26,0.42,vUV.y);',
    '  vec3 Nb=normalize(normalize(vN)+vec3(-gx,gy,0.0)*0.6*brush);',
    '  vec3 V=normalize(uEye-vP);vec3 H=normalize(uSun+V);',
    '  float lum=dot(c,vec3(0.299,0.587,0.114));',
    '  float sp=pow(max(dot(Nb,H),0.0),22.0);float dif=max(dot(normalize(vN),uSun),0.0);',
    '  vec3 col=c*(0.84+0.12*dif);',
    '  col+=vec3(1.0,0.80,0.52)*sp*0.22*brush*(0.3+lum);',
    '  col=mix(col,col*vec3(1.05,0.95,0.80),0.6)*0.94;',
    '  float ctr=0.5+0.45*sin(uTime*0.17);',
    '  col+=vec3(1.0,0.74,0.40)*exp(-pow((vUV.x+vUV.y*0.35-ctr)/0.20,2.0))*0.06;',
    '  vec2 q=max(abs(vUV-0.5)*2.0,vec2(1e-4));',
    '  float ed=pow(pow(q.x,6.0)+pow(q.y,6.0),1.0/6.0)+(fbm(vUV*vec2(10.0,7.0)+uTime*0.02)-0.5)*0.07;',
    '  col=mix(col,vec3(0.16,0.09,0.045),smoothstep(0.80,0.97,ed)*0.9);',
    '  float a=1.0-smoothstep(0.92,1.0,ed);',
    '  if(a<0.004)discard;',
    '  gl_FragColor=vec4(col,a*uAlpha*uFade);}'
  ].join('\n');

  // Glow ribbons (arcs, pillars)
  var VS_RIBBON = 'attribute vec3 aPos;attribute vec2 aSX;attribute vec4 aCol;uniform mat4 uVP;varying vec2 vSX;varying vec4 vCol;' +
    'void main(){vSX=aSX;vCol=aCol;gl_Position=uVP*vec4(aPos,1.0);}';
  var FS_RIBBON = FS_HEAD + COMMON_U + LEFTFADE + [
    'varying vec2 vSX;varying vec4 vCol;',
    'void main(){float a=abs(vSX.y);float core=exp(-a*a*30.0);float halo=exp(-a*a*4.5)*(1.0-a*a);',
    '  float shim=0.85+0.15*sin(vSX.x*60.0-uTime*7.0);',
    '  vec3 c=vCol.rgb*halo*0.55*shim+mix(vCol.rgb,vec3(1.0,0.97,0.88),0.55)*core*1.25;',
    '  gl_FragColor=vec4(c*vCol.a*uAlpha*leftFade(0.2),0.0);}'
  ].join('\n');

  // Billboard sprites: 0 glow, 1 ring, 2 star-flare
  var VS_SPRITE = 'attribute vec3 aCenter;attribute vec3 aCS;attribute vec4 aCol;attribute float aKind;uniform mat4 uVP;uniform vec3 uRight,uUp;' +
    'varying vec2 vC;varying vec4 vCol;varying float vKind;' +
    'void main(){vC=aCS.xy;vCol=aCol;vKind=aKind;vec3 p=aCenter+(uRight*aCS.x+uUp*aCS.y)*aCS.z;gl_Position=uVP*vec4(p,1.0);}';
  var FS_SPRITE = FS_HEAD + COMMON_U + LEFTFADE + [
    'varying vec2 vC;varying vec4 vCol;varying float vKind;',
    'void main(){float r=length(vC);float g;',
    '  if(vKind<0.5){g=exp(-r*r*7.0)*0.55+exp(-r*r*45.0)*1.1;}',
    '  else if(vKind<1.5){g=exp(-pow((r-0.72)/0.07,2.0))*0.9+exp(-r*r*6.0)*0.12;}',
    '  else{float rays=exp(-abs(vC.x)*26.0)*exp(-abs(vC.y)*2.4)+exp(-abs(vC.y)*26.0)*exp(-abs(vC.x)*2.4);',
    '    vec2 dq=vec2(vC.x+vC.y,vC.x-vC.y)*0.7071;',
    '    float rays2=exp(-abs(dq.x)*30.0)*exp(-abs(dq.y)*4.5)+exp(-abs(dq.y)*30.0)*exp(-abs(dq.x)*4.5);',
    '    g=exp(-r*r*9.0)*0.5+exp(-r*r*70.0)*1.6+rays*0.7+rays2*0.3;}',
    '  g*=1.0-smoothstep(0.82,1.0,r);',
    '  vec3 c=mix(vCol.rgb,vec3(1.0,0.98,0.92),clamp(g-1.0,0.0,1.0)*0.6)*g;',
    '  gl_FragColor=vec4(c*vCol.a*uAlpha*leftFade(0.2),0.0);}'
  ].join('\n');

  // Engraved brass / gold bands (compass trim, armillary rings)
  var VS_METAL = 'attribute vec3 aPos;attribute vec3 aNrm;attribute vec2 aUV;uniform mat4 uVP;varying vec3 vP,vN;varying vec2 vUV;' +
    'void main(){vP=aPos;vN=aNrm;vUV=aUV;gl_Position=uVP*vec4(aPos,1.0);}';
  var FS_METAL = FS_HEAD + COMMON_U + LEFTFADE + [
    'uniform vec3 uEye,uL1,uL1Col,uL2,uL2Col,uBase;uniform float uTicks,uOpacity;',
    'varying vec3 vP,vN;varying vec2 vUV;',
    'void main(){vec3 n=normalize(vN);vec3 V=normalize(uEye-vP);if(dot(n,V)<0.0)n=-n;',
    '  vec3 H1=normalize(uL1+V),H2=normalize(uL2+V);',
    '  vec3 c=uBase*(0.30+0.22*(n.y*0.5+0.5));',
    '  c+=uBase*uL1Col*max(dot(n,uL1),0.0)*0.9+uL1Col*pow(max(dot(n,H1),0.0),48.0)*1.4;',
    '  c+=uBase*uL2Col*max(dot(n,uL2),0.0)*0.7+uL2Col*pow(max(dot(n,H2),0.0),48.0)*1.0;',
    '  c+=uBase*0.30*pow(1.0-max(dot(n,V),0.0),2.0);',
    '  float th=vUV.x*uTicks;float tick=smoothstep(0.80,0.95,abs(fract(th)-0.5)*2.0);',
    '  float major=smoothstep(0.90,0.98,abs(fract(th/6.0)-0.5)*2.0);',
    '  float eng=max(tick*step(abs(vUV.y),0.5),major*step(abs(vUV.y),0.92));',
    '  float line=exp(-pow((abs(vUV.y)-0.68)/0.07,2.0));',
    '  c*=1.0-0.6*max(eng,line*0.55);',
    '  c+=vec3(1.0,0.85,0.55)*pow(max(sin(vUV.x*12.566-uTime*1.5),0.0),40.0)*0.5;',
    '  gl_FragColor=vec4(c,uOpacity*uAlpha*leftFade(0.25));}'
  ].join('\n');

  // Translucent zellige star tiles
  var VS_TILE = 'attribute vec3 aPos;attribute vec3 aNrm;attribute float aRad;attribute vec4 aCol;uniform mat4 uVP;' +
    'varying vec3 vP,vN;varying float vR;varying vec4 vCol;' +
    'void main(){vP=aPos;vN=aNrm;vR=aRad;vCol=aCol;gl_Position=uVP*vec4(aPos,1.0);}';
  var FS_TILE = FS_HEAD + COMMON_U + LEFTFADE + [
    'uniform vec3 uEye,uSun;varying vec3 vP,vN;varying float vR;varying vec4 vCol;',
    'void main(){vec3 n=normalize(vN);vec3 V=normalize(uEye-vP);if(dot(n,V)<0.0)n=-n;',
    '  vec3 H=normalize(uSun+V);float sp=pow(max(dot(n,H),0.0),48.0);',
    '  float fres=pow(1.0-max(dot(n,V),0.0),3.0);float dif=max(dot(n,uSun),0.0);',
    '  float rim=smoothstep(0.80,0.92,vR);float inner=exp(-pow((vR-0.50)/0.035,2.0));',
    '  vec3 gold=vec3(1.0,0.78,0.38);',
    '  vec3 c=mix(vCol.rgb*(0.55+0.55*dif),gold*(0.65+0.6*dif),max(rim,inner*0.8));',
    '  c+=gold*sp*2.2+vec3(1.0,0.85,0.6)*fres*0.25;',
    '  float a=vCol.a*(0.40+0.5*max(rim,inner)+sp*0.8);',
    '  gl_FragColor=vec4(c,clamp(a,0.0,1.0)*uAlpha*leftFade(0.0));}'
  ].join('\n');

  // Volumetric sun-beam / mist planes (slide 6)
  var VS_FX = 'attribute vec2 aUV;uniform mat4 uVP;uniform vec2 uHalf;uniform float uZ,uCurve,uY0;varying vec2 vP,vL;' +
    'void main(){vec2 l=aUV*2.0-1.0;vec2 xy=l*uHalf;vL=l;vP=xy+vec2(0.0,uY0);' +
    'gl_Position=uVP*vec4(xy.x,xy.y+uY0,uZ-uCurve*xy.x*xy.x,1.0);}';
  var FS_FX = FS_HEAD + COMMON_U + NOISE + LEFTFADE + [
    'uniform float uMode,uInt;uniform vec2 uSun,uBand;uniform vec3 uCol;varying vec2 vP,vL;',
    'void main(){float edge=(1.0-smoothstep(0.35,1.0,abs(vL.x)))*(1.0-smoothstep(0.25,1.0,abs(vL.y)));edge*=edge;',
    '  if(uMode<0.5){vec2 d=vP-uSun;float r=length(d)+1e-3;vec2 dir=d/r;',
    '    float rays=pow(noise(dir*4.5+vec2(uTime*0.035,-uTime*0.028)),2.2)*1.3+pow(noise(dir*11.0+vec2(-uTime*0.06,uTime*0.05)+7.0),3.5)*0.9;',
        '    float fall=exp(-r*0.16)*smoothstep(0.2,2.0,r)+0.0;',
    '    float motes=smoothstep(0.86,1.0,noise(vP*26.0+vec2(-uTime*0.6,uTime*0.15)))*noise(vP*3.0+uTime*0.2);',
    '    gl_FragColor=vec4(uCol*(rays*fall+motes*fall*0.6)*uInt*edge*uAlpha*leftFade(0.3),0.0);',
    '  } else {',
    '    float n=fbm(vP*vec2(0.22,0.6)+vec2(-uTime*0.07,0.0));float n2=fbm(vP*vec2(0.5,1.1)+vec2(-uTime*0.13,uTime*0.03)+3.0);',
    '    float band=exp(-pow((vP.y-uBand.x)/uBand.y,2.0));',
    '    float m=smoothstep(0.30,0.80,n*0.65+n2*0.5)*band*edge;',
    '    gl_FragColor=vec4(uCol*(0.85+0.3*n2),m*uInt*uAlpha*leftFade(0.4));}}'
  ].join('\n');

  // Billboarded text glyphs (year markers)
  var VS_LABEL = 'attribute vec2 aPos;uniform mat4 uVP;uniform vec3 uCenter,uRight,uUp;uniform vec2 uSize;uniform vec4 uRect;varying vec2 vUV;' +
    'void main(){vec2 t=aPos*0.5+0.5;vUV=vec2(mix(uRect.x,uRect.z,t.x),mix(uRect.w,uRect.y,t.y));' +
    'gl_Position=uVP*vec4(uCenter+uRight*aPos.x*uSize.x+uUp*aPos.y*uSize.y,1.0);}';
  var FS_LABEL = FS_HEAD + COMMON_U + LEFTFADE +
    'uniform sampler2D uTex;uniform vec4 uColor;uniform float uShadow;varying vec2 vUV;' +
    'void main(){vec4 s=texture2D(uTex,vUV);float f=leftFade(0.2);' +
    'if(uShadow>0.5){gl_FragColor=vec4(uColor.rgb,s.a*uColor.a*uAlpha*f);}else{gl_FragColor=vec4(uColor.rgb*s.a*uColor.a*uAlpha*f,0.0);}}';

  /* ---------------------------------------------------------------- module */
  function create(gl, assets, shared) {
    shared = shared || {};
    var errors = [];
    var disposed = false;
    var enabled = [];

    function compile(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error('shader compile: ' + log);
      }
      return s;
    }
    function program(name, vs, fs, attrs) {
      var p = gl.createProgram();
      var v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, v); gl.attachShader(p, f);
      gl.bindAttribLocation(p, 0, attrs[0]);
      gl.linkProgram(p);
      gl.deleteShader(v); gl.deleteShader(f);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(name + ' link: ' + gl.getProgramInfoLog(p));
      var a = {};
      for (var i = 0; i < attrs.length; i++) a[attrs[i]] = gl.getAttribLocation(p, attrs[i]);
      return { p: p, a: a, u: {}, name: name };
    }
    function U(pr, n) { var l = pr.u[n]; if (l === undefined) l = pr.u[n] = gl.getUniformLocation(pr.p, n); return l; }
    function u1(pr, n, x) { var l = U(pr, n); if (l) gl.uniform1f(l, x); }
    function u2(pr, n, x, y) { var l = U(pr, n); if (l) gl.uniform2f(l, x, y); }
    function u3(pr, n, v) { var l = U(pr, n); if (l) gl.uniform3f(l, v[0], v[1], v[2]); }
    function u4(pr, n, v) { var l = U(pr, n); if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]); }
    function u4v(pr, n, arr) { var l = U(pr, n); if (l) gl.uniform4fv(l, arr); }
    function uM(pr, n, m) { var l = U(pr, n); if (l) gl.uniformMatrix4fv(l, false, m); }
    function uTex(pr, n, tex, unit) { var l = U(pr, n); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); if (l) gl.uniform1i(l, unit); }

    function bindAttrs(pr, buf, layout) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      var stride = 0, i; for (i = 0; i < layout.length; i += 2) stride += layout[i + 1];
      var off = 0;
      for (i = 0; i < layout.length; i += 2) {
        var loc = pr.a[layout[i]];
        if (loc !== undefined && loc >= 0) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, layout[i + 1], gl.FLOAT, false, stride * 4, off * 4);
          enabled.push(loc);
        }
        off += layout[i + 1];
      }
    }
    function unbindAttrs() { for (var i = 0; i < enabled.length; i++) gl.disableVertexAttribArray(enabled[i]); enabled.length = 0; }

    /* ---- programs */
    var P = {};
    try {
      P.water = program('water', VS_FULL, FS_WATER, ['aPos']);
      P.dusk = program('dusk', VS_FULL, FS_DUSK, ['aPos']);
      P.veil = program('veil', VS_FULL, FS_VEIL, ['aPos']);
      P.dome = program('dome', VS_DOME, FS_DOME, ['aUV']);
      P.cloth = program('cloth', VS_CLOTH, FS_CLOTH, ['aUV']);
      P.relief = program('relief', VS_RELIEF, FS_RELIEF, ['aUV', 'aDepth']);
      P.ribbon = program('ribbon', VS_RIBBON, FS_RIBBON, ['aPos', 'aSX', 'aCol']);
      P.sprite = program('sprite', VS_SPRITE, FS_SPRITE, ['aCenter', 'aCS', 'aCol', 'aKind']);
      P.metal = program('metal', VS_METAL, FS_METAL, ['aPos', 'aNrm', 'aUV']);
      P.tile = program('tile', VS_TILE, FS_TILE, ['aPos', 'aNrm', 'aRad', 'aCol']);
      P.fx = program('fx', VS_FX, FS_FX, ['aUV']);
      P.label = program('label', VS_LABEL, FS_LABEL, ['aPos']);
    } catch (e) {
      errors.push(String(e && e.message || e));
      if (root.console) root.console.error('[HOC_LIVING_MEDIEVAL]', e);
    }
    var ok = !!P.label;

    /* ---- static geometry */
    var buffers = [];
    function staticBuf(data, target) {
      var b = gl.createBuffer(); target = target || gl.ARRAY_BUFFER;
      gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); buffers.push(b); return b;
    }
    var quad = staticBuf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    function grid(nx, ny, u0, u1, v0, v1) {
      var vs = new Float32Array((nx + 1) * (ny + 1) * 2), k = 0, i, j;
      for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) { vs[k++] = lerp(u0, u1, i / nx); vs[k++] = lerp(v0, v1, j / ny); }
      var idx = new Uint16Array(nx * ny * 6); k = 0;
      for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
        var a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
      return { vb: staticBuf(vs), ib: staticBuf(idx, gl.ELEMENT_ARRAY_BUFFER), count: idx.length, nx: nx, ny: ny };
    }
    // map extends slightly past the image so the atmospheric fade has room outside the artwork
    var gDome = grid(48, 32, -0.08, 1.08, -0.14, 1.14);
    var gCloth = grid(44, 32, 0, 1, 0, 1);
    var gRelief = grid(48, 32, 0, 1, 0, 1);
    var gFx = grid(32, 8, 0, 1, 0, 1);
    var reliefDepth = new Float32Array(49 * 33);
    var depthBuf = gl.createBuffer(); buffers.push(depthBuf);
    gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf); gl.bufferData(gl.ARRAY_BUFFER, reliefDepth, gl.STATIC_DRAW);
    var depthReady = false;
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    /* ---- dynamic batches */
    function Batch(stride) { this.stride = stride; this.data = new Float32Array(stride * 6000); this.n = 0; this.buf = gl.createBuffer(); this.cap = 0; buffers.push(this.buf); }
    Batch.prototype.reset = function () { this.n = 0; };
    Batch.prototype.ensure = function (verts) {
      var need = (this.n + verts) * this.stride;
      if (need > this.data.length) { var nd = new Float32Array(Math.max(need, this.data.length * 2)); nd.set(this.data); this.data = nd; }
    };
    Batch.prototype.upload = function () {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      var len = this.n * this.stride;
      if (len > this.cap) { this.cap = this.data.length; gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW); }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data.subarray(0, len));
    };
    var RIB = new Batch(9), SPR = new Batch(11), MET = new Batch(8), TIL = new Batch(11);

    function ribbon(pts, ss, cols, halfW, eye) {
      var n = pts.length; if (n < 2) return;
      RIB.ensure((n - 1) * 6);
      var side = [], i;
      for (i = 0; i < n; i++) {
        var a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
        var tg = sub(b, a), vw = sub(eye, pts[i]);
        var sd = norm(cross(tg, vw)); var w = typeof halfW === 'number' ? halfW : halfW[i];
        side.push([sd[0] * w, sd[1] * w, sd[2] * w]);
      }
      var d = RIB.data, k = RIB.n * 9;
      function put(i, s) {
        var p = pts[i], sd = side[i], c = cols[i];
        d[k++] = p[0] + sd[0] * s; d[k++] = p[1] + sd[1] * s; d[k++] = p[2] + sd[2] * s;
        d[k++] = ss[i]; d[k++] = s; d[k++] = c[0]; d[k++] = c[1]; d[k++] = c[2]; d[k++] = c[3];
      }
      for (i = 0; i < n - 1; i++) { put(i, -1); put(i, 1); put(i + 1, 1); put(i, -1); put(i + 1, 1); put(i + 1, -1); }
      RIB.n += (n - 1) * 6;
    }
    var CORNERS = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
    function sprite(p, size, col, kind) {
      if (col[3] <= 0.002 || size <= 0) return;
      SPR.ensure(6);
      var d = SPR.data, k = SPR.n * 11;
      for (var i = 0; i < 6; i++) {
        d[k++] = p[0]; d[k++] = p[1]; d[k++] = p[2];
        d[k++] = CORNERS[i * 2]; d[k++] = CORNERS[i * 2 + 1]; d[k++] = size;
        d[k++] = col[0]; d[k++] = col[1]; d[k++] = col[2]; d[k++] = col[3]; d[k++] = kind;
      }
      SPR.n += 6;
    }
    // quad strip between two point rows (a: across=-1, b: across=+1) with given normals
    function metalStrip(A, B, NA, NB, us) {
      var n = A.length; MET.ensure((n - 1) * 6);
      var d = MET.data, k = MET.n * 8;
      function put(P, N, u, s) { d[k++] = P[0]; d[k++] = P[1]; d[k++] = P[2]; d[k++] = N[0]; d[k++] = N[1]; d[k++] = N[2]; d[k++] = u; d[k++] = s; }
      for (var i = 0; i < n - 1; i++) {
        put(A[i], NA[i], us[i], -1); put(B[i], NB[i], us[i], 1); put(B[i + 1], NB[i + 1], us[i + 1], 1);
        put(A[i], NA[i], us[i], -1); put(B[i + 1], NB[i + 1], us[i + 1], 1); put(A[i + 1], NA[i + 1], us[i + 1], -1);
      }
      MET.n += (n - 1) * 6;
    }
    function basisFor(n) {
      var a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      var e1 = norm(cross(a, n)); var e2 = cross(n, e1); return [e1, e2];
    }
    // armillary band: cylinder segment around axis n (width along n)
    function ringBracelet(C, n, R, hw, spin, seg) {
      var b = basisFor(n), A = [], B = [], NA = [], us = [];
      for (var i = 0; i <= seg; i++) {
        var th = i / seg * TAU + spin, dir = add(mulv(b[0], Math.cos(th)), mulv(b[1], Math.sin(th)));
        var P = add(C, mulv(dir, R));
        A.push(add(P, mulv(n, -hw))); B.push(add(P, mulv(n, hw))); NA.push(dir); us.push(i / seg);
      }
      metalStrip(A, B, NA, NA, us);
    }
    // astrolabe limb: flat annulus in the plane perpendicular to n
    function ringAnnulus(C, n, R, hw, spin, seg) {
      var b = basisFor(n), A = [], B = [], NA = [], us = [];
      for (var i = 0; i <= seg; i++) {
        var th = i / seg * TAU + spin, dir = add(mulv(b[0], Math.cos(th)), mulv(b[1], Math.sin(th)));
        A.push(add(C, mulv(dir, R - hw))); B.push(add(C, mulv(dir, R + hw))); NA.push(n); us.push(i / seg);
      }
      metalStrip(A, B, NA, NA, us);
    }

    /* ---- year glyph texture (own texture, no network) */
    var labelTex = null;
    try {
      if (typeof document !== 'undefined') {
        var cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
        var cx = cv.getContext('2d');
        cx.clearRect(0, 0, 512, 256);
        cx.textAlign = 'center'; cx.textBaseline = 'middle';
        cx.font = '600 96px "Avenir Next", "Helvetica Neue", "Segoe UI", Arial, system-ui, sans-serif';
        cx.fillStyle = '#fff'; cx.shadowColor = 'rgba(255,255,255,0.9)'; cx.shadowBlur = 14;
        cx.fillText('1099', 256, 66); cx.fillText('1187', 256, 194);
        cx.shadowBlur = 0; cx.fillText('1099', 256, 66); cx.fillText('1187', 256, 194);
        labelTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, labelTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    } catch (e) { errors.push('label texture: ' + e.message); labelTex = null; }

    /* ---- helpers */
    function texAt(i) { return shared && shared.textures ? shared.textures[i] || null : null; }
    function aspectOf(i, def) {
      var a = assets && assets[i] && assets[i].aspect;
      if (a) return a;
      var im = shared.images && shared.images[i];
      return im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : def;
    }
    function texelOf(i, w, h) {
      var im = shared.images && shared.images[i];
      return im && im.naturalWidth ? [1 / im.naturalWidth, 1 / im.naturalHeight] : [1 / w, 1 / h];
    }

    var C = null; // per-frame common uniforms
    function common(pr) {
      gl.useProgram(pr.p);
      uM(pr, 'uVP', C.cam.vp); u2(pr, 'uRes', C.W, C.H); u1(pr, 'uSafe', C.safe); u1(pr, 'uAlpha', C.alpha);
      u1(pr, 'uTime', C.t); u3(pr, 'uEye', C.cam.eye);
    }
    function blendAlpha() { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); }
    function blendAdd() { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); }
    function fullscreen(pr) { bindAttrs(pr, quad, ['aPos', 2]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); unbindAttrs(); }
    function drawGrid(pr, g) {
      bindAttrs(pr, g.vb, ['aUV', 2]);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ib);
      gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
      unbindAttrs();
    }
    function flushRibbons() {
      if (!RIB.n) return; RIB.upload(); common(P.ribbon); blendAdd(); gl.depthMask(false);
      bindAttrs(P.ribbon, RIB.buf, ['aPos', 3, 'aSX', 2, 'aCol', 4]); gl.drawArrays(gl.TRIANGLES, 0, RIB.n); unbindAttrs(); RIB.reset();
    }
    function flushSprites() {
      if (!SPR.n) return; SPR.upload(); common(P.sprite); u3(P.sprite, 'uRight', C.cam.right); u3(P.sprite, 'uUp', C.cam.up);
      blendAdd(); gl.depthMask(false);
      bindAttrs(P.sprite, SPR.buf, ['aCenter', 3, 'aCS', 3, 'aCol', 4, 'aKind', 1]); gl.drawArrays(gl.TRIANGLES, 0, SPR.n); unbindAttrs(); SPR.reset();
    }
    function flushMetal(opts) {
      if (!MET.n) return; MET.upload(); common(P.metal);
      u3(P.metal, 'uL1', opts.l1); u3(P.metal, 'uL1Col', opts.c1); u3(P.metal, 'uL2', opts.l2); u3(P.metal, 'uL2Col', opts.c2);
      u3(P.metal, 'uBase', opts.base); u1(P.metal, 'uTicks', opts.ticks); u1(P.metal, 'uOpacity', opts.opacity);
      blendAlpha(); gl.depthMask(true);
      bindAttrs(P.metal, MET.buf, ['aPos', 3, 'aNrm', 3, 'aUV', 2]); gl.drawArrays(gl.TRIANGLES, 0, MET.n); unbindAttrs(); MET.reset();
    }
    function veil(col, left, vig) {
      gl.disable(gl.DEPTH_TEST); blendAlpha();
      common(P.veil); u3(P.veil, 'uCol', col); u1(P.veil, 'uLeft', left); u1(P.veil, 'uVig', vig);
      fullscreen(P.veil);
    }
    function waterBackdrop(o) {
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); blendAlpha();
      var pr = P.water; common(pr);
      uM(pr, 'uInvVP', C.cam.inv); u1(pr, 'uWaterY', o.y); u1(pr, 'uGlow', o.glow);
      u3(pr, 'uMoon', o.moon); u3(pr, 'uDeep', o.deep); u3(pr, 'uFog', o.fog); u3(pr, 'uGlowCol', o.glowCol); u2(pr, 'uGlowR', o.glowR[0], o.glowR[1]);
      fullscreen(pr);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    }
    // parabolic arc samples between two map points
    function arcSamples(surf, uvA, uvB, h, p, n, bulge, colFn, alpha) {
      var pts = [], ss = [], cols = [];
      var A = surf(uvA), B = surf(uvB), lat = norm([-(B[2] - A[2]), 0, B[0] - A[0]]);
      var m = Math.max(2, Math.ceil(n * p) + 1);
      for (var k = 0; k < m; k++) {
        var s = p * k / (m - 1);
        var base = surf([lerp(uvA[0], uvB[0], s), lerp(uvA[1], uvB[1], s)]);
        var lift = 4 * h * s * (1 - s), bl = (bulge || 0) * Math.sin(PI * s);
        pts.push([base[0] + lat[0] * bl, base[1] + lift, base[2] + lat[2] * bl]);
        ss.push(s);
        var c = colFn(s, p), taper = smooth(0, 0.05, s) * (p < 1 ? 1 : smooth(1, 0.95, s));
        cols.push([c[0], c[1], c[2], alpha * taper]);
      }
      return { pts: pts, ss: ss, cols: cols, head: pts[pts.length - 1] };
    }
    function pointOnArc(surf, uvA, uvB, h, s, bulge) {
      var A = surf(uvA), B = surf(uvB), lat = norm([-(B[2] - A[2]), 0, B[0] - A[0]]);
      var base = surf([lerp(uvA[0], uvB[0], s), lerp(uvA[1], uvB[1], s)]);
      var bl = (bulge || 0) * Math.sin(PI * s);
      return [base[0] + lat[0] * bl, base[1] + 4 * h * s * (1 - s), base[2] + lat[2] * bl];
    }
    function pillar(P0, height, col, w) {
      var pts = [], ss = [], cols = [];
      for (var k = 0; k <= 6; k++) {
        var s = k / 6; pts.push([P0[0], P0[1] + height * s, P0[2]]); ss.push(s);
        cols.push([col[0], col[1], col[2], col[3] * Math.pow(1 - s, 1.6)]);
      }
      ribbon(pts, ss, cols, w, C.cam.eye);
    }

    /* ---- smoothed interaction */
    var S = { ox: 0, oy: 0, mx: 0, my: 0, lastT: null, slide: -1 };
    function readState(st, t, slideIndex) {
      st = st || {};
      var dt = S.lastT === null ? 0.016 : clamp(t - S.lastT, 0, 0.1); S.lastT = t;
      var k = 1 - Math.exp(-dt * 5.5);
      if (S.slide !== slideIndex) { k = 1; S.slide = slideIndex; }
      S.ox += (clamp(+st.orbitX || 0, -1, 1) - S.ox) * k;
      S.oy += (clamp(+st.orbitY || 0, -1, 1) - S.oy) * k;
      S.mx += (clamp(+st.mouseX || 0, -1, 1) - S.mx) * k;
      S.my += (clamp(+st.mouseY || 0, -1, 1) - S.my) * k;
      var dpr = +st.dpr || 1;
      var W = st.width ? Math.max(1, Math.round(st.width * dpr)) : gl.drawingBufferWidth;
      var H = st.height ? Math.max(1, Math.round(st.height * dpr)) : gl.drawingBufferHeight;
      return {
        W: W, H: H, asp: W / H,
        alpha: st.alpha === undefined ? 1 : clamp(+st.alpha, 0, 1),
        safe: st.safeLeft === undefined ? 0.44 : clamp(+st.safeLeft, 0, 0.8)
      };
    }

    /* ================================================================ SLIDE 4 · c. 750 */
    var A_W = 10, A_D = 10 / aspectOf(2, 1280 / 694), A_CX = 1 / 24, A_CZ = 1 / 12, A_ELL = [5.6, A_D * 0.6];
    var A_ORIGIN = UMAYYAD.medina;
    var A_CITIES = [
      { uv: UMAYYAD.mecca, size: 1.0, col: [1.0, 0.90, 0.62] },
      { uv: UMAYYAD.medina, size: 1.0, col: [1.0, 0.90, 0.62] },
      { uv: UMAYYAD.damascus, size: 1.45, col: [1.0, 0.80, 0.42] },
      { uv: UMAYYAD.jerusalem, size: 0.9, col: [1.0, 0.86, 0.55] },
      { uv: UMAYYAD.cairo, size: 1.0, col: [1.0, 0.80, 0.45] },
      { uv: UMAYYAD.cordoba, size: 1.15, col: [1.0, 0.78, 0.40] },
      { uv: UMAYYAD.samarkand, size: 1.15, col: [1.0, 0.78, 0.40] }
    ];
    var A_WAVE_MAX = 1.25, A_WAVE_T = 3.2;
    function waveEase(x) { x = clamp(x, 0, 1); return 0.5 * (1 - (1 - x) * (1 - x)) + 0.5 * x * x * (3 - 2 * x); }
    function aWaveR(eT) { return A_WAVE_MAX * waveEase(eT / A_WAVE_T); }
    A_CITIES.forEach(function (c) {
      var d = Math.sqrt(Math.pow((c.uv[0] - A_ORIGIN[0]) * 1.8444, 2) + Math.pow(c.uv[1] - A_ORIGIN[1], 2));
      c.d = d; var lo = 0, hi = A_WAVE_T; for (var k = 0; k < 30; k++) { var mid = (lo + hi) / 2; if (aWaveR(mid) < d) lo = mid; else hi = mid; } c.tReach = d >= A_WAVE_MAX ? 99 : hi;
    });
    var A_ARCS = [
      { a: UMAYYAD.mecca, b: UMAYYAD.jerusalem, t0: 0.40, dur: 1.0 },
      { a: UMAYYAD.damascus, b: UMAYYAD.cairo, t0: 0.70, dur: 1.0 },
      { a: UMAYYAD.damascus, b: UMAYYAD.samarkand, t0: 0.95, dur: 1.45, rose: true },
      { a: UMAYYAD.damascus, b: UMAYYAD.cordoba, t0: 1.20, dur: 1.75 },
      { a: UMAYYAD.cairo, b: UMAYYAD.cordoba, t0: 1.65, dur: 1.65 }
    ];
    var aLift = 0;
    function aSurf(uv) {
      var x = (uv[0] - 0.5) * A_W, z = (uv[1] - 0.5) * A_D;
      return [x, -(x * x * A_CX + z * z * A_CZ) + aLift + 0.02, z];
    }

    function renderUmayyad(t, eT) {
      var ent = easeOut3(eT / 3.0);
      var fovy = 38 * PI / 180, safe = C.safe;
      var cx = safe + (0.985 - safe) * 0.5;
      var pitch = lerp(1.18, 0.90, ent) + S.oy * 0.26 + S.my * 0.03;
      var yaw = lerp(-0.42, -0.07, ent) + S.ox * 0.6 + S.mx * 0.05 + Math.sin(t * 0.05) * 0.05;
      var dist = fitDist(10.6, 6.6, (0.985 - safe) * 0.99, 0.84, fovy, C.asp) * lerp(1.22, 1.0, ent);
      C.cam = makeCam([0.1, -0.30, 0.05], yaw, pitch, dist, fovy, C.asp, cx, 0.53);
      aLift = lerp(-0.9, 0, easeOut3(eT / 1.4));
      var fadeIn = smooth(0, 0.9, eT);
      var moon = norm([0.5, 0.34, -1]);

      waterBackdrop({ y: -2.1, glow: 0.55 * fadeIn, moon: moon, deep: [0.016, 0.048, 0.098], fog: [0.020, 0.044, 0.085],
        glowCol: [0.95, 0.62, 0.25], glowR: [6.5, 4.0] });

      var R = aWaveR(eT), front = (1 - smooth(3.0, 4.2, eT)) * smooth(0, 0.15, eT);
      var cityU = new Float32Array(28);
      var reveal = A_CITIES.map(function (c, i) {
        var rv = smooth(-0.02, 0.06, R - c.d);
        cityU[i * 4] = c.uv[0]; cityU[i * 4 + 1] = c.uv[1]; cityU[i * 4 + 2] = rv; cityU[i * 4 + 3] = 0;
        return rv;
      });

      var tex = texAt(2);
      if (tex) {
        blendAlpha(); gl.depthMask(true);
        var pr = P.dome; common(pr);
        uTex(pr, 'uTex', tex, 0); var txA = texelOf(2, 1280, 694); u2(pr, 'uTexel', txA[0], txA[1]);
        u2(pr, 'uSize', A_W, A_D); u2(pr, 'uCurv', A_CX, A_CZ); u1(pr, 'uLift', aLift);
        u1(pr, 'uWaveR', R); u1(pr, 'uFront', front); u1(pr, 'uFade', fadeIn);
        u2(pr, 'uOrigin', A_ORIGIN[0], A_ORIGIN[1]); u2(pr, 'uEll', A_ELL[0], A_ELL[1]);
        u4v(pr, 'uCity[0]', cityU); u3(pr, 'uMoon', moon);
        drawGrid(pr, gDome);
      }

      // brass compass horizon ring just outside the map's fade, slightly lower
      var seg = 260, pe = 2, rows = [[], [], []], us = [];
      for (var i = 0; i <= seg; i++) {
        var th = i / seg * TAU, c = Math.cos(th), s = Math.sin(th);
        var ex = Math.sign(c) * Math.pow(Math.abs(c), 2 / pe), ez = Math.sign(s) * Math.pow(Math.abs(s), 2 / pe);
        for (var r = 0; r < 3; r++) {
          var sc = [0.988, 1.0, 1.014][r], x = ex * 6.5 * sc, z = ez * 4.1 * sc;
          var y = aLift - 1.32 + [0.02, 0.028, 0.0][r];
          rows[r].push([x, y, z]);
        }
        us.push(i / seg);
      }
      var nUp = rows[0].map(function (p, i) { var o = norm([rows[2][i][0] - p[0], 0, rows[2][i][2] - p[2]]); return norm([-o[0] * 0.6, 1, -o[2] * 0.6]); });
      var nOut = rows[0].map(function (p, i) { var o = norm([rows[2][i][0] - p[0], 0, rows[2][i][2] - p[2]]); return norm([o[0] * 0.7, 1, o[2] * 0.7]); });
      metalStrip(rows[0], rows[1], nUp, nUp, us);
      metalStrip(rows[1], rows[2], nOut, nOut, us);
      flushMetal({ l1: moon, c1: [0.55, 0.62, 0.85], l2: norm([0.2, 1, 0.55]), c2: [1.0, 0.74, 0.42],
        base: [0.80, 0.58, 0.26], ticks: 144, opacity: 0.70 * fadeIn });

      // cardinal compass points on the ring
      [0, 0.25, 0.5, 0.75].forEach(function (f, j) {
        var p = rows[1][Math.round(f * seg)];
        sprite([p[0], p[1] + 0.05, p[2]], 0.42, [1.0, 0.78, 0.42, 0.55 * fadeIn * (0.8 + 0.2 * Math.sin(t * 1.3 + j))], 2);
      });

      // city beacons, pillars and arrival flashes
      A_CITIES.forEach(function (c, i) {
        var rv = reveal[i]; if (rv <= 0.001) return;
        var P0 = aSurf(c.uv), pulse = 0.85 + 0.15 * Math.sin(t * 2.6 + i * 1.7);
        sprite([P0[0], P0[1] + 0.05, P0[2]], 0.34 * c.size * pulse, [c.col[0], c.col[1], c.col[2], rv], 2);
        pillar(P0, 0.7 * c.size * rv, [c.col[0], c.col[1] * 0.92, c.col[2] * 0.8, 0.55 * rv], 0.06);
        var age = eT - c.tReach;
        if (age > 0 && age < 1.3) sprite([P0[0], P0[1] + 0.08, P0[2]], 0.5 + age * 1.5, [1.0, 0.78, 0.40, Math.pow(1 - age / 1.3, 2) * 0.9], 0);
      });
      // origin burst at Medina / Mecca
      if (eT < 1.6) { var O = aSurf(A_ORIGIN); sprite([O[0], O[1] + 0.1, O[2]], 0.6 + eT * 2.4, [1.0, 0.82, 0.5, Math.pow(1 - eT / 1.6, 2)], 0); }

      // five trade / cultural arcs
      A_ARCS.forEach(function (arc, i) {
        var p = easeInOut((eT - arc.t0) / arc.dur); if (p <= 0) return;
        var A = aSurf(arc.a), B = aSurf(arc.b), dist = Math.sqrt(Math.pow(A[0] - B[0], 2) + Math.pow(A[2] - B[2], 2));
        var h = 0.35 + 0.28 * dist;
        var breathe = p >= 1 ? 0.78 + 0.22 * Math.sin(t * 1.3 + i * 1.1) : 1;
        var c0 = arc.rose ? [1.0, 0.58, 0.38] : [1.0, 0.80, 0.42], c1 = [1.0, 0.64, 0.24];
        var smp = arcSamples(aSurf, arc.a, arc.b, h, p, 64, 0, function (s) { return mix3(c0, c1, Math.sin(PI * s)); }, 0.95 * breathe);
        ribbon(smp.pts, smp.ss, smp.cols, 0.085, C.cam.eye);
        if (p < 1) sprite(smp.head, 0.42, [1.0, 0.85, 0.55, 1.0], 2);
        else {
          for (var k = 0; k < 2; k++) {
            var s1 = (t * 0.2 + i * 0.31 + k * 0.5) % 1; if (k === 1) s1 = 1 - s1;
            var q = pointOnArc(aSurf, arc.a, arc.b, h, s1, 0);
            sprite(q, 0.2, [1.0, 0.9, 0.65, smooth(0, 0.08, s1) * smooth(1, 0.92, s1)], 0);
          }
        }
      });
      flushRibbons();
      flushSprites();
      veil([0.008, 0.016, 0.035], 0.80, 0.55);
    }

    /* ================================================================ SLIDE 5 · 1099 / 1187 */
    var B_W = 10, B_D = 10 / aspectOf(3, 1120 / 702);
    var bT = 0, bDrop = 0;
    function bHeight(uv) {
      var x = (uv[0] - 0.5) * B_W, z = (uv[1] - 0.5) * B_D, qx = Math.abs(uv[0] - 0.5) * 2, qy = Math.abs(uv[1] - 0.5) * 2;
      var curl = 0.30 * Math.pow(qx, 4) + 0.22 * Math.pow(qy, 4) + 0.25 * Math.pow(qx * qy, 3);
      return 0.13 * Math.sin(x * 0.55 + bT * 0.8) * Math.cos(z * 0.7 - bT * 0.55) + 0.05 * Math.sin(x * 1.25 - z * 0.9 + bT * 1.3) + curl;
    }
    function bSurf(uv) { return [(uv[0] - 0.5) * B_W, bHeight(uv) + bDrop + 0.03, (uv[1] - 0.5) * B_D]; }
    var CRIMSON = [1.0, 0.20, 0.12], AMBER = [1.0, 0.64, 0.20], EMERALD = [0.18, 0.92, 0.48], GOLD = [1.0, 0.84, 0.38];
    var JER_RED = [1.0, 0.36, 0.16], JER_GREEN = [0.25, 1.0, 0.50];
    var B_ARCS = [
      { a: CRUSADES.clermont, t0: 0.20, dur: 1.50, act: 1 },
      { a: CRUSADES.cologne, t0: 0.40, dur: 1.55, act: 1 },
      { a: CRUSADES.venice, t0: 0.65, dur: 1.55, act: 1 },
      { a: CRUSADES.constantinople, t0: 1.00, dur: 1.45, act: 1 },
      { a: CRUSADES.cairo, t0: 2.70, dur: 1.30, act: 2, h: 0.95, bulge: -1.25 },
      { a: CRUSADES.damascus, t0: 2.95, dur: 1.30, act: 2, h: 1.10, bulge: -0.95 }
    ];

    function renderCrusades(t, eT) {
      bT = t;
      var ent = easeOut3(eT / 2.8), fovy = 38 * PI / 180, safe = C.safe;
      var cx = safe + (0.985 - safe) * 0.47;
      var pitch = lerp(1.12, 0.86, ent) + S.oy * 0.26 + S.my * 0.03;
      var yaw = lerp(0.50, 0.12, ent) + S.ox * 0.6 + S.mx * 0.05 + Math.sin(t * 0.05) * 0.04;
      var focus = easeInOut((eT - 2.4) / 2.2);
      var dist = fitDist(10.2, 7.4, (0.985 - safe) * 1.02, 0.86, fovy, C.asp) * lerp(1.2, 1.0, ent) * lerp(1.0, 0.86, focus);
      bT = t; bDrop = lerp(1.1, 0, easeOut3(eT / 1.5));
      var Jf = bSurf(CRUSADES.jerusalem);
      var tgt = mix3([0.30, 0.20, 0.10], [Jf[0] - 1.6, 0.75, Jf[2] - 0.6], 0.42 * focus);
      C.cam = makeCam(tgt, yaw - 0.06 * focus, pitch - 0.10 * focus, dist, fovy, C.asp, cx + 0.02 * focus, 0.54);
      var fadeIn = smooth(0, 0.8, eT);
      var fl1 = 0.86 + 0.08 * Math.sin(t * 11.0) + 0.06 * Math.sin(t * 23.0 + 1.3);
      var fl2 = 0.86 + 0.08 * Math.sin(t * 13.0 + 2.0) + 0.06 * Math.sin(t * 19.0 + 0.4);

      waterBackdrop({ y: -1.7, glow: 0.65 * fadeIn, moon: norm([0.55, 0.32, -1]), deep: [0.030, 0.040, 0.058], fog: [0.034, 0.030, 0.034],
        glowCol: [1.0, 0.55, 0.22], glowR: [6.0, 4.2] });

      var J = bSurf(CRUSADES.jerusalem);
      var green = smooth(3.95, 4.9, eT);
      var jerCol = mix3(JER_RED, JER_GREEN, green);
      var jerOn = smooth(1.5, 1.8, eT);
      var astro = [J[0], J[1] + 1.75, J[2]];

      // landing shockwaves
      var rings = new Float32Array(24);
      B_ARCS.forEach(function (arc, i) {
        var age = eT - (arc.t0 + arc.dur);
        var col = arc.act === 1 ? [1.0, 0.42, 0.18] : [0.45, 1.0, 0.55];
        rings[i * 4] = age >= 0 ? age : -1; rings[i * 4 + 1] = col[0]; rings[i * 4 + 2] = col[1]; rings[i * 4 + 3] = col[2];
      });

      var tex = texAt(3);
      if (tex) {
        blendAlpha(); gl.depthMask(true);
        var pr = P.cloth; common(pr);
        uTex(pr, 'uTex', tex, 0); var txB = texelOf(3, 1120, 702); u2(pr, 'uTexel', txB[0], txB[1]);
        u2(pr, 'uSize', B_W, B_D); u1(pr, 'uDrop', bDrop); u1(pr, 'uFade', fadeIn);
        u3(pr, 'uL1', [-3.6, 2.8, 3.6]); u3(pr, 'uC1', mulv([1.0, 0.70, 0.40], fl1));
        u3(pr, 'uL2', [5.2, 3.0, 0.8]); u3(pr, 'uC2', mulv([1.0, 0.66, 0.36], fl2));
        u3(pr, 'uL3', astro); u3(pr, 'uC3', mulv(jerCol, jerOn));
        u2(pr, 'uJer', CRUSADES.jerusalem[0], CRUSADES.jerusalem[1]);
        u4v(pr, 'uRing[0]', rings); u4(pr, 'uJerCol', [jerCol[0], jerCol[1], jerCol[2], jerOn]);
        drawGrid(pr, gCloth);
      }

      // counter-rotating engraved armillary rings above Jerusalem
      var ringIn = smooth(0.6, 1.8, eT);
      if (ringIn > 0) {
        var n1 = norm([Math.sin(0.95) * Math.cos(t * 0.15), Math.cos(0.95), Math.sin(0.95) * Math.sin(t * 0.15)]);
        var n2 = norm([Math.sin(1.25) * Math.cos(-t * 0.21 + 2.0), Math.cos(1.25), Math.sin(1.25) * Math.sin(-t * 0.21 + 2.0)]);
        ringBracelet(astro, n1, 0.66 * lerp(0.6, 1, ringIn), 0.06, t * 0.5, 180);
        ringAnnulus(astro, n2, 0.50 * lerp(0.6, 1, ringIn), 0.045, -t * 0.7, 160);
        flushMetal({ l1: norm([-0.5, 0.7, 0.6]), c1: mulv([1.0, 0.72, 0.42], fl1), l2: norm([0.6, 0.4, 0.5]), c2: mulv(jerCol, 0.7),
          base: [1.0, 0.78, 0.36], ticks: 72, opacity: ringIn * 0.97 });
        sprite(astro, 0.9, [jerCol[0], jerCol[1] * 0.9, jerCol[2] * 0.7, 0.30 * ringIn], 0);
        sprite(astro, 0.22, [1.0, 0.92, 0.7, 0.9 * ringIn], 2);
      }

      // the arcs
      B_ARCS.forEach(function (arc, i) {
        var p = easeInOut((eT - arc.t0) / arc.dur); if (p <= 0) return;
        var A = bSurf(arc.a), d = Math.sqrt(Math.pow(A[0] - J[0], 2) + Math.pow(A[2] - J[2], 2));
        var h = arc.h || (0.5 + 0.30 * d), bulge = arc.bulge || 0;
        var alpha, colFn;
        if (arc.act === 1) {
          var dim = smooth(3.0, 4.4, eT);
          alpha = lerp(1.0, 0.34, dim) * (p >= 1 ? 0.8 + 0.2 * Math.sin(t * 1.4 + i) : 1);
          colFn = function (s) { var c = mix3(CRIMSON, AMBER, s); return mix3(c, [0.75, 0.28, 0.16], dim * 0.6); };
        } else {
          alpha = p >= 1 ? 0.85 + 0.15 * Math.sin(t * 1.6 + i) : 1;
          colFn = function (s) { return mix3(EMERALD, GOLD, smooth(0.55, 1.0, s)); };
        }
        var smp = arcSamples(bSurf, arc.a, CRUSADES.jerusalem, h, p, 64, bulge, colFn, alpha);
        ribbon(smp.pts, smp.ss, smp.cols, arc.act === 1 ? 0.09 : 0.13, C.cam.eye);
        var A0 = bSurf(arc.a);
        var srcCol = arc.act === 1 ? CRIMSON : EMERALD;
        sprite([A0[0], A0[1] + 0.04, A0[2]], 0.32, [srcCol[0], srcCol[1], srcCol[2], 0.85 * smooth(0, 0.1, p) * (arc.act === 1 ? lerp(1, 0.5, smooth(3.0, 4.4, eT)) : 1)], 2);
        if (p < 1) sprite(smp.head, 0.45, arc.act === 1 ? [1.0, 0.62, 0.32, 1] : [0.7, 1.0, 0.6, 1], 2);
        else {
          var land = eT - (arc.t0 + arc.dur);
          if (land < 1.0) sprite([J[0], J[1] + 0.1, J[2]], 0.6 + land * 2.2, arc.act === 1 ? [1.0, 0.45, 0.2, Math.pow(1 - land, 2)] : [0.5, 1.0, 0.6, Math.pow(1 - land, 2)], 0);
          var speed = arc.act === 1 ? 0.16 : 0.24;
          for (var k = 0; k < 2; k++) {
            var s1 = (t * speed + i * 0.27 + k * 0.5) % 1;
            var q = pointOnArc(bSurf, arc.a, CRUSADES.jerusalem, h, s1, bulge);
            var mc = arc.act === 1 ? [1.0, 0.7, 0.45] : [0.75, 1.0, 0.7];
            sprite(q, 0.2, [mc[0], mc[1], mc[2], alpha * smooth(0, 0.08, s1) * smooth(1, 0.92, s1)], 0);
          }
        }
      });

      // Jerusalem beacon
      if (jerOn > 0) {
        var pul = 0.85 + 0.15 * Math.sin(t * 3.0);
        sprite([J[0], J[1] + 0.06, J[2]], 0.55 * pul, [jerCol[0], jerCol[1], jerCol[2], jerOn], 2);
        pillar(J, 1.2, [jerCol[0], jerCol[1], jerCol[2], 0.5 * jerOn], 0.07);
      }
      flushRibbons();
      flushSprites();

      // year glyph above the armillary
      if (labelTex && eT > 1.1) {
        var y1 = smooth(1.2, 1.7, eT) * (1 - smooth(3.9, 4.4, eT)), y2 = smooth(4.1, 4.6, eT);
        var lp = add(astro, mulv(C.cam.up, 0.95));
        var pr2 = P.label; common(pr2); gl.depthMask(false); gl.disable(gl.DEPTH_TEST);
        uTex(pr2, 'uTex', labelTex, 0);
        u3(pr2, 'uRight', C.cam.right); u3(pr2, 'uUp', C.cam.up); u3(pr2, 'uCenter', lp); u2(pr2, 'uSize', 0.80, 0.40);
        bindAttrs(pr2, quad, ['aPos', 2]);
        [[y1, [0, 0, 1, 0.5], [1.0, 0.56, 0.36]], [y2, [0, 0.5, 1, 1], [0.55, 1.0, 0.62]]].forEach(function (L) {
          if (L[0] <= 0.001) return;
          u4(pr2, 'uRect', L[1]);
          blendAlpha(); u1(pr2, 'uShadow', 1); u4(pr2, 'uColor', [0.05, 0.025, 0.01, 0.85 * L[0]]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          blendAdd(); u1(pr2, 'uShadow', 0); u4(pr2, 'uColor', [L[2][0], L[2][1], L[2][2], L[0]]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        });
        unbindAttrs(); gl.enable(gl.DEPTH_TEST);
      }
      veil([0.022, 0.015, 0.012], 0.80, 0.55);
    }

    /* ================================================================ SLIDE 6 · 1492 */
    var C_W = 10, C_H = 10 / aspectOf(4, 1120 / 724), C_R = 12, C_AMP = 0.55;
    var BLOBS = [   // u, v, ru, rv, amplitude  — composition of Pradilla's painting
      [0.24, 0.52, 0.10, 0.27, 0.85],   // Boabdil on the dark horse
      [0.22, 0.31, 0.05, 0.08, 0.55],   // Boabdil's head / turban
      [0.07, 0.56, 0.07, 0.26, 0.55],   // Nasrid retinue, far left
      [0.41, 0.62, 0.035, 0.18, 0.45],  // page, centre
      [0.54, 0.52, 0.08, 0.28, 0.70],   // Ferdinand in red on his bay
      [0.69, 0.52, 0.10, 0.30, 0.80],   // Isabella on the white horse
      [0.63, 0.70, 0.05, 0.22, 0.95],   // page in black, foreground
      [0.86, 0.66, 0.09, 0.31, 1.15],   // courtier with sceptre & tabard, right foreground
      [0.95, 0.42, 0.06, 0.20, 0.50],   // armoured riders, far right
      [0.76, 0.16, 0.09, 0.18, 0.15]    // cypress (mid-ground)
    ];
    function buildDepth() {
      var img = shared.images && shared.images[4];
      var gx = 49, gy = 33, px = null, cw = gx * 2, ch = gy * 2;
      if (img && img.naturalWidth && typeof document !== 'undefined') {
        try {
          var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
          var c2 = cv.getContext('2d'); c2.drawImage(img, 0, 0, cw, ch); px = c2.getImageData(0, 0, cw, ch).data;
        } catch (e) { px = null; errors.push('granada depth sampling: ' + e.message); }
      }
      var d = new Float32Array(gx * gy), i, j;
      for (j = 0; j < gy; j++) for (i = 0; i < gx; i++) {
        var u = i / (gx - 1), v = j / (gy - 1);
        var z = smooth(0.36, 1.0, v) * 0.9 - 0.2;
        z += -0.6 * Math.exp(-(Math.pow((u - 0.24) / 0.16, 2) + Math.pow((v - 0.25) / 0.07, 2)));  // Alhambra hill
        for (var b = 0; b < BLOBS.length; b++) {
          var B = BLOBS[b]; z += B[4] * Math.exp(-(Math.pow((u - B[0]) / B[2], 2) + Math.pow((v - B[1]) / B[3], 2)));
        }
        var skyW;
        if (px) {
          var x0 = Math.min(cw - 1, Math.round(u * (cw - 1))), y0 = Math.min(ch - 1, Math.round(v * (ch - 1))), k = (y0 * cw + x0) * 4;
          var r = px[k] / 255, g = px[k + 1] / 255, bl = px[k + 2] / 255;
          var mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), lum = 0.299 * r + 0.587 * g + 0.114 * bl, sat = mx > 0 ? (mx - mn) / mx : 0;
          var sky = lum > 0.50 && (sat < 0.30 || bl > r * 1.02) ? 1 : 0;
          skyW = sky * (1 - smooth(0.30, 0.42, v));
        } else {
          skyW = (1 - smooth(0.22, 0.36, v)) * (u > 0.6 && u < 0.9 ? 0.3 : 1);
        }
        z = lerp(z, -1.3, skyW);
        z *= smooth(0, 0.08, Math.min(u, 1 - u, v, 1 - v));
        d[j * gx + i] = z;
      }
      for (var pass = 0; pass < 2; pass++) {
        var o = new Float32Array(d.length);
        for (j = 0; j < gy; j++) for (i = 0; i < gx; i++) {
          var s = 0, n = 0;
          for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
            var ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= gx || jj >= gy) continue; s += d[jj * gx + ii]; n++;
          }
          o[j * gx + i] = s / n;
        }
        d = o;
      }
      reliefDepth = d;
      gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf); gl.bufferData(gl.ARRAY_BUFFER, reliefDepth, gl.STATIC_DRAW);
      return !!px;
    }

    var ZELLIGE = [[0.12, 0.30, 0.78], [0.10, 0.62, 0.66], [0.10, 0.56, 0.34], [0.88, 0.60, 0.16], [0.93, 0.87, 0.72], [0.42, 0.20, 0.26]];
    var TILES = (function () {
      var rnd = mulberry(1492), out = [];
      for (var i = 0; i < 65; i++) {
        var P = 12 + rnd() * 7;
        out.push({
          P: P, off: P * (0.45 - rnd() * 0.95),
          x0: 3.6 + rnd() * 2.6, y0: -4.0 + rnd() * 1.2, z0: 1.3 + rnd() * 2.0,
          span: 10 + rnd() * 4, rise: 7.4 + rnd() * 2.4, ph: rnd() * TAU,
          axis: norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), spin: (0.35 + rnd() * 0.6) * (rnd() < 0.5 ? -1 : 1),
          size: 0.11 + rnd() * 0.14, col: ZELLIGE[Math.floor(rnd() * ZELLIGE.length)], a: 0.45 + rnd() * 0.35
        });
      }
      return out;
    })();
    var STAR = (function () { var v = []; for (var i = 0; i < 16; i++) { var a = i / 16 * TAU, r = i % 2 ? 0.765 : 1; v.push([Math.cos(a) * r, Math.sin(a) * r]); } return v; })();
    function rotAxis(v, ax, ang) {
      var c = Math.cos(ang), s = Math.sin(ang), d = dot(ax, v), cr = cross(ax, v);
      return [v[0] * c + cr[0] * s + ax[0] * d * (1 - c), v[1] * c + cr[1] * s + ax[1] * d * (1 - c), v[2] * c + cr[2] * s + ax[2] * d * (1 - c)];
    }
    function buildTiles(t, eT) {
      TIL.ensure(65 * 48);
      var d = TIL.data, k = TIL.n * 11;
      for (var i = 0; i < TILES.length; i++) {
        var T = TILES[i], life = (eT + T.off) / T.P;
        if (life < 0) continue;
        var s = life % 1;
        var op = T.a * smooth(0, 0.08, s) * smooth(1, 0.82, s);
        if (op < 0.003) continue;
        var cx = T.x0 - s * T.span, cy = T.y0 + s * T.rise + 0.35 * Math.sin(s * TAU * 1.3 + T.ph), cz = T.z0 + 0.3 * Math.sin(s * 5 + T.ph);
        var ang = t * T.spin + T.ph, nrm = rotAxis([0, 0, 1], T.axis, ang);
        var ex = rotAxis([1, 0, 0], T.axis, ang), ey = rotAxis([0, 1, 0], T.axis, ang), sz = T.size;
        for (var e = 0; e < 16; e++) {
          var a = STAR[e], b = STAR[(e + 1) % 16];
          var pa = [cx + (ex[0] * a[0] + ey[0] * a[1]) * sz, cy + (ex[1] * a[0] + ey[1] * a[1]) * sz, cz + (ex[2] * a[0] + ey[2] * a[1]) * sz];
          var pb = [cx + (ex[0] * b[0] + ey[0] * b[1]) * sz, cy + (ex[1] * b[0] + ey[1] * b[1]) * sz, cz + (ex[2] * b[0] + ey[2] * b[1]) * sz];
          var vs = [[cx, cy, cz, 0], [pa[0], pa[1], pa[2], 1], [pb[0], pb[1], pb[2], 1]];
          for (var q = 0; q < 3; q++) {
            d[k++] = vs[q][0]; d[k++] = vs[q][1]; d[k++] = vs[q][2];
            d[k++] = nrm[0]; d[k++] = nrm[1]; d[k++] = nrm[2]; d[k++] = vs[q][3];
            d[k++] = T.col[0]; d[k++] = T.col[1]; d[k++] = T.col[2]; d[k++] = op;
          }
        }
        TIL.n += 48;
      }
    }
    function fxPlane(mode, z, curve, y0, half, sun, band, col, inten) {
      var pr = P.fx; common(pr);
      u1(pr, 'uMode', mode); u1(pr, 'uZ', z); u1(pr, 'uCurve', curve); u1(pr, 'uY0', y0); u2(pr, 'uHalf', half[0], half[1]);
      u2(pr, 'uSun', sun[0], sun[1]); u2(pr, 'uBand', band[0], band[1]); u3(pr, 'uCol', col); u1(pr, 'uInt', inten);
      if (mode < 0.5) blendAdd(); else blendAlpha();
      gl.depthMask(false);
      drawGrid(pr, gFx);
    }

    function renderGranada(t, eT) {
      if (!depthReady) {
        var img = shared.images && shared.images[4];
        if (img && img.naturalWidth) { buildDepth(); depthReady = true; }
      }
      var ent = easeOut3(eT / 4.0), fovy = 36 * PI / 180, safe = C.safe;
      var cx = safe + (0.985 - safe) * 0.5;
      var yaw = 0.30 * (1 - ent) + 0.11 * Math.sin(t * 0.11) + S.ox * 0.38 + S.mx * 0.05;
      var pitch = 0.05 + 0.035 * Math.sin(t * 0.07 + 1.0) + S.oy * 0.16 + S.my * 0.025;
      var dist = fitDist(10.0, C_H * 1.0, (0.985 - safe) * 1.0, 0.84, fovy, C.asp) * lerp(1.14, 1.0, ent);
      C.cam = makeCam([0.0, 0.0, 0.25], yaw, pitch, dist, fovy, C.asp, cx, 0.48);
      var fadeIn = smooth(0, 1.2, eT), depthIn = easeOut3((eT - 0.2) / 2.4);
      var SUNW = [-3.9, 2.7, -3.0];
      var sunDir = norm(sub(SUNW, C.cam.eye));
      var sunL = norm([-0.6 + 0.35 * Math.sin(t * 0.13), 0.5, 0.62]);

      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); blendAlpha();
      common(P.dusk); uM(P.dusk, 'uInvVP', C.cam.inv); u3(P.dusk, 'uSunDir', sunDir); fullscreen(P.dusk);
      gl.enable(gl.DEPTH_TEST);

      // god-rays behind the canvas
      fxPlane(0, -3.0, 0.0, 0.8, [16, 9], [-3.9, 2.7], [0, 1], [1.0, 0.66, 0.32], 0.50 * fadeIn);
      fxPlane(1, -2.6, 0.02, -0.2, [16, 6], [0, 0], [0.4, 0.9], [0.62, 0.40, 0.34], 0.40 * fadeIn);

      var tex = texAt(4);
      if (tex) {
        blendAlpha(); gl.depthMask(true);
        var pr = P.relief; common(pr);
        uTex(pr, 'uTex', tex, 0);
        var tx = texelOf(4, 1120, 724);
        u2(pr, 'uTexel', tx[0], tx[1]); u3(pr, 'uSun', sunL); u1(pr, 'uFade', fadeIn);
        u2(pr, 'uSize', C_W, C_H); u1(pr, 'uR', C_R); u1(pr, 'uAmp', C_AMP * depthIn);
        bindAttrs(pr, gRelief.vb, ['aUV', 2]);
        var dl = pr.a.aDepth;
        if (dl >= 0) { gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf); gl.enableVertexAttribArray(dl); gl.vertexAttribPointer(dl, 1, gl.FLOAT, false, 4, 0); enabled.push(dl); }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gRelief.ib);
        gl.drawElements(gl.TRIANGLES, gRelief.count, gl.UNSIGNED_SHORT, 0);
        unbindAttrs();
      }

      // Sierra mist threading between the Alhambra (pushed back) and the riders (pushed forward)
      fxPlane(1, -0.15, 1 / (2 * C_R), 0.9, [7.0, 2.0], [0, 0], [1.05, 0.40], [0.96, 0.78, 0.62], 0.36 * fadeIn);

      // 65 drifting zellige stars
      buildTiles(t, eT);
      if (TIL.n) {
        TIL.upload(); var tp = P.tile; common(tp); u3(tp, 'uSun', sunL);
        blendAlpha(); gl.depthMask(false);
        bindAttrs(tp, TIL.buf, ['aPos', 3, 'aNrm', 3, 'aRad', 1, 'aCol', 4]); gl.drawArrays(gl.TRIANGLES, 0, TIL.n); unbindAttrs(); TIL.reset();
      }
      // foreground ground-mist and front god-rays
      fxPlane(1, 1.5, 0.02, -3.0, [11, 2.8], [0, 0], [-3.2, 0.8], [0.90, 0.62, 0.44], 0.40 * fadeIn);
      fxPlane(0, 2.3, 0.0, 0.6, [14, 8], [-3.4, 2.5], [0, 1], [1.0, 0.70, 0.38], 0.09 * fadeIn);
      veil([0.030, 0.017, 0.012], 0.80, 0.50);
    }

    /* ================================================================ controller */
    function resetState() {
      gl.disable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ZERO);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.useProgram(null);
    }

    function render(slideIndex, t, enterT, state) {
      if (disposed || !ok) return false;
      if (slideIndex !== 3 && slideIndex !== 4 && slideIndex !== 5) return false;
      t = +t || 0; enterT = Math.max(0, +enterT || 0);
      var R = readState(state, t, slideIndex);
      C = { W: R.W, H: R.H, asp: R.asp, alpha: R.alpha, safe: R.safe, t: t, cam: null };
      try {
        gl.viewport(0, 0, R.W, R.H);
        gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
        gl.colorMask(true, true, true, true); gl.depthMask(true); gl.clearDepth(1);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
        RIB.reset(); SPR.reset(); MET.reset(); TIL.reset();
        if (slideIndex === 3) renderUmayyad(t, enterT);
        else if (slideIndex === 4) renderCrusades(t, enterT);
        else renderGranada(t, enterT);
      } catch (e) {
        unbindAttrs();
        if (errors.length < 20) errors.push(String(e && e.message || e));
      }
      resetState();
      return true;
    }

    function dispose() {
      if (disposed) return; disposed = true;
      for (var k in P) if (P[k]) gl.deleteProgram(P[k].p);
      for (var i = 0; i < buffers.length; i++) gl.deleteBuffer(buffers[i]);
      if (labelTex) gl.deleteTexture(labelTex);
    }

    return {
      render: render,
      hitTest: function () { return -1; },
      dispose: dispose,
      errors: errors,
      cities: { umayyad: UMAYYAD, crusades: CRUSADES }
    };
  }

  root.HOC_LIVING_MEDIEVAL = { create: create, CITIES: { umayyad: UMAYYAD, crusades: CRUSADES } };
})(typeof window !== 'undefined' ? window : this);
