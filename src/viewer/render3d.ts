// 3D-рендер объёма на WebGL2: ray marching по 3D-текстуре.
// Режимы: DVR (передаточная функция), MIP, изоповерхность.
import type { Volume } from './volume';
import { timeSlicer } from './yield';
import { encodeWebm, pickWebmCodec } from './video';
import type { ToothRegion } from './teeth3d';

export type Mode3D = 'teeth' | 'dvr' | 'mip' | 'iso';
export type TFPreset = 'bone' | 'teeth' | 'skin' | 'xray';
export type Quality = 'lite' | 'normal' | 'high';

const TARGET: Record<Quality, number> = { lite: 192, normal: 320, high: 448 };

const VS = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler3D uVol;
uniform sampler2D uTF;
uniform sampler3D uMask;  // доля зуба в вокселе (разметка), линейно
uniform sampler3D uIds;   // номер зуба FDI, ближайший
uniform float uHasLab;
uniform float uSelId;
uniform float uJaw;     // 0 — обе, 1 — только верхние, 2 — только нижние
uniform float uJawZ;    // плоскость смыкания (координаты бокса)
uniform mat4 uInvVP;
uniform vec2 uRes;
uniform vec3 uSize;      // физический размер, нормирован: max = 1
uniform vec3 uClipMin;   // 0..1
uniform vec3 uClipMax;
uniform vec3 uTexel;
uniform int uMode;       // 0 dvr, 1 mip, 2 iso
uniform float uStep;
uniform float uIso;
uniform float uMetal;
uniform vec2 uWin;       // окно для MIP: lo, hi (0..1)
uniform float uRefStep;
// режим «Зубы»
uniform float uTooth;    // порог зуба
uniform float uBoneLo;   // нижняя граница «стеклянной» кости
uniform float uEnamel;
uniform float uSee;      // 1 — просвет: зуб полупрозрачный, видны каналы
uniform float uGlass;    // плотность стекла кости 0..1
uniform vec3 uSelC;      // выбранный зуб (координаты бокса)
uniform vec3 uSelA;
uniform vec4 uSelR;      // r, t0, t1, on
uniform float uIsolate;
uniform float uOpen;     // «открыть рот»: угол поворота нижней челюсти, рад
uniform vec2 uHinge;     // ось поворота (у суставов): y, z в координатах бокса
uniform float uFade;     // выбран зуб: остальные приглушены (0..1)
out vec4 fragColor;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }

vec2 hitBox(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax){
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}
float rawId(vec3 q){ return floor(texture(uIds, q / uSize + 0.5).r * 255.0 + 0.5); }
// Верхняя (неподвижная) часть: по разметке зуба, иначе — выше плоскости смыкания
bool upperAt(vec3 q){
  if (uHasLab > 0.5) { float id = rawId(q); if (id > 0.5 && id < 100.0) return id < 30.0; }
  return q.z >= uJawZ;
}
// «Открыть рот»: точка снимка для точки на экране. Нижняя челюсть повёрнута вокруг оси у суставов.
// w: 0 — пусто (щель между челюстями), 1 — верхняя часть, 2 — нижняя челюсть
vec4 S(vec3 p){
  if (uOpen <= 0.0) return vec4(p, 1.0);
  if (upperAt(p)) return vec4(p, 1.0);
  float c = cos(uOpen), s = sin(uOpen);
  vec2 d = p.yz - uHinge;
  vec3 q = vec3(p.x, uHinge + vec2(d.x * c + d.y * s, -d.x * s + d.y * c));
  if (any(greaterThan(abs(q), uSize * 0.5)) || upperAt(q)) return vec4(p, 0.0);
  return vec4(q, 2.0);
}
float sampleQ(vec3 q){ return texture(uVol, q / uSize + 0.5).r; }
float sampleV(vec3 p){ vec4 s = S(p); return s.w > 0.5 ? sampleQ(s.xyz) : 0.0; }
vec3 grad(vec3 p){
  vec4 s = S(p);
  if (s.w < 0.5) return vec3(0.0);
  vec3 tc = s.xyz / uSize + 0.5;
  vec3 g = vec3(
    texture(uVol, tc + vec3(uTexel.x,0,0)).r - texture(uVol, tc - vec3(uTexel.x,0,0)).r,
    texture(uVol, tc + vec3(0,uTexel.y,0)).r - texture(uVol, tc - vec3(0,uTexel.y,0)).r,
    texture(uVol, tc + vec3(0,0,uTexel.z)).r - texture(uVol, tc - vec3(0,0,uTexel.z)).r);
  if (s.w > 1.5) { float c = cos(uOpen), sn = sin(uOpen); g.yz = vec2(g.y * c - g.z * sn, g.y * sn + g.z * c); }
  return g;
}
vec3 shade(vec3 base, vec3 n, vec3 v){
  vec3 l = normalize(v + vec3(0.25, 0.0, 0.35));
  float diff = abs(dot(n, l));
  vec3 h = normalize(l + v);
  float spec = pow(abs(dot(n, h)), 36.0);
  float rim = pow(1.0 - abs(dot(n, v)), 2.5);
  return base * (0.28 + 0.72 * diff) + vec3(spec * 0.35) + base * rim * 0.18;
}

float selMaskQ(vec3 p){
  vec3 d = p - uSelC;
  float t = dot(d, uSelA);
  vec3 q = d - uSelA * t;
  float r = uSelR.x * (1.0 - 0.25 * smoothstep(uSelR.y + 0.4 * (uSelR.z - uSelR.y), uSelR.z, t));
  return (t >= uSelR.y && t <= uSelR.z && dot(q, q) <= r * r) ? 1.0 : 0.0;
}
float selMask(vec3 p){ vec4 s = S(p); return s.w > 0.5 ? selMaskQ(s.xyz) : 0.0; }
float toothId(vec3 p){ vec4 s = S(p); return s.w > 0.5 ? rawId(s.xyz) : 0.0; }
// по разметке, если она есть: пломба верхнего зуба, сомкнутая с нижним, остаётся с верхним
bool jawHiddenQ(vec3 q){ return uJaw > 0.5 && (uJaw < 1.5) != upperAt(q); }
bool jawHidden(vec3 p){ return jawHiddenQ(S(p).xyz); }
float toothF(vec3 p0, bool isol){
  vec4 s = S(p0);
  if (s.w < 0.5) return 0.0;
  vec3 p = s.xyz;
  if (uHasLab > 0.5) {
    float m = texture(uMask, p / uSize + 0.5).r;
    float id = rawId(p);
    if (isol && abs(id - uSelId) > 0.5) m = 0.0;
    if (uJaw > 0.5) {
      float q = floor(id / 10.0);
      bool up = q < 2.5;
      if ((uJaw < 1.5) != up) m = 0.0;
    }
    return m;
  }
  if (jawHiddenQ(p)) return 0.0;
  return sampleQ(p) * (isol ? selMaskQ(p) : 1.0);
}
// Зуб или металл. В разметке коронки и мосты часто не входят в маску зуба —
// металл всё равно показываем непрозрачным (золотом), как в режиме без разметки.
bool solidAt(vec3 p, bool isol, float tT){
  if (toothF(p, isol) >= tT) return true;
  return uHasLab > 0.5 && !isol && !jawHidden(p) && sampleV(p) >= uMetal;
}
vec3 toothColor(float inner){
  if (inner >= uMetal) return vec3(0.97, 0.73, 0.22);
  if (inner >= uEnamel) return vec3(0.97, 0.96, 0.92);
  return mix(vec3(0.84, 0.79, 0.69), vec3(0.95, 0.92, 0.85), smoothstep(uTooth, uEnamel, inner));
}

void main(){
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec4 nearP = uInvVP * vec4(ndc, -1.0, 1.0);
  vec4 farP  = uInvVP * vec4(ndc,  1.0, 1.0);
  vec3 ro = nearP.xyz / nearP.w;
  vec3 rd = normalize(farP.xyz / farP.w - ro);
  vec3 half_ = uSize * 0.5;
  vec3 bmin = -half_ + uClipMin * uSize;
  vec3 bmax = -half_ + uClipMax * uSize;
  // открытый рот: нижняя челюсть опускается ниже исходного бокса
  if (uOpen > 0.0) bmin.z -= 1.1 * sin(uOpen);
  vec2 t = hitBox(ro, rd, bmin, bmax);
  if (t.x >= t.y || t.y < 0.0) { fragColor = vec4(0.0); return; }
  t.x = max(t.x, 0.0);
  float jitter = hash(gl_FragCoord.xy) * uStep;
  vec3 view = -rd;

  if (uMode == 3) {
    // Зубы: непрозрачные (или полупрозрачные в «просвете»), кость — стекло
    vec4 acc = vec4(0.0);
    bool isol = uIsolate > 0.5;
    bool fadeOn = !isol && uFade > 0.001 && (uHasLab > 0.5 ? uSelId > 0.5 : uSelR.w > 0.5);
    float glass = uGlass * (fadeOn ? 1.0 - 0.88 * uFade : 1.0);
    bool prevIn = false;
    float sPrev = t.x + jitter;
    for (float s = t.x + jitter; s < t.y; s += uStep) {
      vec3 p = ro + rd * s;
      float tT = uHasLab > 0.5 ? 0.5 : uTooth;
      float v = sampleV(p);
      bool inT = solidAt(p, isol, tT);
      if (uSee > 0.5 && inT && prevIn && v >= uMetal) {
        // металл внутри зуба (пломба, материал в канале) — непрозрачное золото
        vec3 g = grad(p);
        vec3 n = length(g) > 1e-5 ? -normalize(g) : view;
        acc.rgb += (1.0 - acc.a) * shade(vec3(0.98, 0.74, 0.22), n, view);
        acc.a = 1.0;
        break;
      }
      if (inT != prevIn) {
        float a = sPrev, b = s;
        for (int i = 0; i < 5; i++) {
          float mid = 0.5 * (a + b);
          vec3 pm = ro + rd * mid;
          bool im = solidAt(pm, isol, tT);
          if (im == inT) b = mid; else a = mid;
        }
        vec3 q = ro + rd * b;
        vec3 g = grad(q);
        vec3 n = length(g) > 1e-5 ? -normalize(g) : view;
        // материал с внутренней стороны границы
        float inner = sampleV(q + rd * uStep * (inT ? 1.6 : -1.6));
        // у поверхности металл смазан интерполяцией — заглядываем глубже, чтобы коронка была цельной
        float deep = sampleV(q + rd * uStep * (inT ? 3.5 : -3.5));
        if (deep >= uMetal) inner = deep;
        vec3 base = toothColor(inner);
        float hl = isol ? 0.0 : uHasLab > 0.5 ? (uSelId > 0.5 && abs(toothId(q - rd * uStep * (inT ? -1.0 : 1.0)) - uSelId) < 0.5 ? 1.0 : 0.0) : uSelR.w * selMask(q);
        base = mix(base, vec3(0.50, 0.86, 0.93), 0.38 * hl);
        vec3 col = shade(base, n, view);
        float al;
        if (inner >= uMetal) al = 1.0;
        else if (uSee > 0.5) { al = inT ? 0.3 : 0.16; col = mix(col, vec3(0.97, 0.95, 0.9), 0.45) * 1.15; }
        else al = inT ? 1.0 : 0.0;
        // выбран зуб: остальные темнее и полупрозрачны, выбранный виден сквозь них
        if (fadeOn && hl < 0.5) { col = mix(col, col * 0.6 + vec3(0.03, 0.06, 0.07), uFade); al *= 1.0 - 0.5 * uFade; }
        acc.rgb += (1.0 - acc.a) * al * col;
        acc.a += (1.0 - acc.a) * al;
        if (acc.a > 0.97) break;
      } else if (!inT && !isol && glass > 0.0 && v > uBoneLo && v < uEnamel && !jawHidden(p) && (uHasLab < 0.5 || toothId(p) != 250.0)) { // ярче эмали вне зуба — металл и его лучи-артефакты, не кость
        vec3 g = grad(p);
        float gl = length(g);
        if (gl > 0.006) {
          vec3 n = g / gl;
          float fres = pow(1.0 - abs(dot(n, view)), 2.2);
          float a0 = clamp(gl * 6.0, 0.0, 1.0) * (0.035 + 0.5 * fres) * glass;
          float a = 1.0 - pow(1.0 - a0, uStep / uRefStep);
          vec3 col = mix(vec3(0.26, 0.24, 0.24), vec3(0.80, 0.73, 0.69), fres);
          acc.rgb += (1.0 - acc.a) * a * col;
          acc.a += (1.0 - acc.a) * a;
        }
      }
      prevIn = inT; sPrev = s;
    }
    fragColor = acc;
    return;
  }

  if (uMode == 1) {
    float m = 0.0;
    for (float s = t.x + jitter; s < t.y; s += uStep) {
      m = max(m, sampleV(ro + rd * s));
    }
    float g = clamp((m - uWin.x) / max(1e-4, uWin.y - uWin.x), 0.0, 1.0);
    fragColor = vec4(vec3(g), g);
    return;
  }

  if (uMode == 2) {
    float prev = 0.0;
    float sPrev = t.x;
    for (float s = t.x + jitter; s < t.y; s += uStep) {
      float v = sampleV(ro + rd * s);
      if (v >= uIso) {
        float a = sPrev, b = s;
        for (int i = 0; i < 6; i++) {
          float mid = 0.5 * (a + b);
          if (sampleV(ro + rd * mid) >= uIso) b = mid; else a = mid;
        }
        vec3 p = ro + rd * b;
        vec3 g = grad(p);
        vec3 n = length(g) > 1e-5 ? -normalize(g) : view;
        float vv = sampleV(p + rd * uStep * 1.5);
        vec3 base = vv > uMetal ? vec3(0.96, 0.72, 0.22) : vec3(0.93, 0.89, 0.80);
        fragColor = vec4(shade(base, n, view), 1.0);
        return;
      }
      prev = v; sPrev = s;
    }
    fragColor = vec4(0.0);
    return;
  }

  vec4 acc = vec4(0.0);
  for (float s = t.x + jitter; s < t.y; s += uStep) {
    vec3 p = ro + rd * s;
    float v = sampleV(p);
    vec4 c = texture(uTF, vec2(v, 0.5));
    if (c.a > 0.002) {
      float a = 1.0 - pow(1.0 - c.a, uStep / uRefStep);
      vec3 g = grad(p);
      vec3 col = c.rgb;
      if (length(g) > 0.004) col = shade(c.rgb, -normalize(g), view);
      acc.rgb += (1.0 - acc.a) * a * col;
      acc.a += (1.0 - acc.a) * a;
      if (acc.a > 0.97) break;
    }
  }
  fragColor = acc;
}`;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function lookAt(eye: V3, target: V3, up: V3): Float32Array {
  const f = norm(sub(target, eye));
  const s = norm(cross(f, up));
  const u = cross(s, f);
  return new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
}
function perspective(fovy: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
    o[i * 4 + j] = s;
  }
  return o;
}
function invert(m: Float32Array): Float32Array {
  const inv = new Float32Array(16);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return inv;
}

type Anchors = { air: number; soft: number; bone: number; cortical: number; dentin: number; enamel: number; metal: number };
const labAnchors = new WeakMap<Volume, Anchors>();
/** Снимок с разметкой зубов: плотности зубов и остальных тканей считаем раздельно */
function anchorsFromLabels(v: Volume, labels: Uint8Array): Anchors {
  const cached = labAnchors.get(v);
  if (cached) return cached;
  const lo = v.min, span = Math.max(1, v.max - v.min), B = 1024;
  const ht = new Uint32Array(B), ho = new Uint32Array(B);
  let nt = 0, no = 0;
  const step = v.data.length > 8e6 ? 3 : 1;
  for (let i = 0; i < v.data.length; i += step) {
    const b = Math.min(B - 1, Math.floor(((v.data[i] - lo) / span) * B));
    if (labels[i]) { ht[b]++; nt++; } else { ho[b]++; no++; }
  }
  const q = (h: Uint32Array, n: number, p: number) => {
    let acc = 0;
    for (let b = 0; b < B; b++) { acc += h[b]; if (acc >= n * p) return lo + ((b + 0.5) / B) * span; }
    return v.max;
  };
  // Без HU металл по яркости не отличить от пересвета. Исключение — наши демо-снимки (8 бит):
  // scripts/mark-metal.mjs пишет металлу ровно 255, а всё остальное ограничивает 250.
  let n255 = 0;
  if (!v.hu && v.max === 255) for (let i = 0; i < v.data.length; i += step) if (v.data[i] === 255) n255++;
  const sampleMetal = n255 * step >= 300;
  const a: Anchors = {
    air: q(ho, no, 0.01), soft: q(ho, no, 0.5), bone: q(ho, no, 0.9), cortical: q(ho, no, 0.99),
    dentin: q(ht, nt, 0.5), enamel: q(ht, nt, 0.95),
    metal: v.hu && v.max > 2500 ? 2800 : sampleMetal ? 251 : v.max + 1, // 251: при уменьшении объёма металл усредняется с соседями (≤ 250)
  };
  labAnchors.set(v, a);
  return a;
}

/** Опорные значения плотности. Для КЛКТ без HU — от перцентилей объёма. */
export function anchors(v: Volume): Anchors {
  if (v.labels && v.labels.length === v.data.length) return anchorsFromLabels(v, v.labels);
  if (v.hu && v.max > 1500) {
    return { air: -1000, soft: 40, bone: 420, cortical: 1150, dentin: 1600, enamel: 2400, metal: 3100 };
  }
  const { p1, p50, p99, p995, p999 } = v.pct;
  return {
    air: p1, soft: p50, bone: p50 + (p99 - p50) * 0.45, cortical: p99,
    dentin: p995, enamel: p999, metal: v.max - (v.max - p999) * 0.15,
  };
}

type TFPoint = [number, number, number, number, number]; // значение, r, g, b, a

function tfPoints(p: TFPreset, a: ReturnType<typeof anchors>): TFPoint[] {
  const ivory: [number, number, number] = [0.92, 0.86, 0.74];
  const gold: [number, number, number] = [1.0, 0.74, 0.2];
  switch (p) {
    case 'bone':
      return [
        [a.bone - 120, ...ivory, 0], [a.bone, 0.82, 0.72, 0.6, 0.015], [a.cortical, ...ivory, 0.2],
        [a.dentin, 0.98, 0.95, 0.88, 0.45], [a.enamel, 1, 1, 0.98, 0.85],
        [a.metal - 150, 1, 1, 0.98, 0.9], [a.metal, ...gold, 1],
      ];
    case 'teeth':
      return [
        [a.dentin * 0.82, ...ivory, 0], [a.dentin, 0.95, 0.9, 0.8, 0.5], [a.enamel, 1, 1, 0.98, 0.9],
        [a.metal - 150, 1, 1, 0.98, 0.95], [a.metal, ...gold, 1],
      ];
    case 'skin':
      return [
        [a.soft - 260, 0.85, 0.6, 0.5, 0], [a.soft - 120, 0.86, 0.62, 0.52, 0.02], [a.soft + 80, 0.86, 0.62, 0.52, 0.02],
        [a.bone - 60, 0.9, 0.7, 0.6, 0.0], [a.cortical, ...ivory, 0.35], [a.enamel, 1, 1, 0.98, 0.85], [a.metal, ...gold, 1],
      ];
    case 'xray':
      return [
        [a.soft - 100, 0, 0, 0, 0], [a.soft, 0.25, 0.3, 0.33, 0.004], [a.cortical, 0.78, 0.82, 0.85, 0.05],
        [a.enamel, 1, 1, 1, 0.18], [a.metal, 1, 1, 1, 0.6],
      ];
  }
}

export interface Clip { min: V3; max: V3 }

const METAL_HALO = 250;
/**
 * Расширение бинарной маски (0/1) кубом (2r+1)³: три прохода по осям, на каждом — скользящий
 * счётчик единиц в окне. Время не зависит от r (раньше окно перебиралось целиком для каждого вокселя).
 */
export function dilateBox(src: Uint8Array<ArrayBuffer>, nx: number, ny: number, nz: number, r: number): Uint8Array<ArrayBuffer> {
  const it = dilateSteps(src, nx, ny, nz, r);
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}
/** То же кусками: между шагами (строками) можно уступить главный поток */
async function dilateBoxSliced(src: Uint8Array<ArrayBuffer>, nx: number, ny: number, nz: number, r: number, slice: ReturnType<typeof timeSlicer>) {
  const it = dilateSteps(src, nx, ny, nz, r);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
    if (slice.due()) await slice.yield();
  }
}
function* dilateSteps(src: Uint8Array<ArrayBuffer>, nx: number, ny: number, nz: number, r: number): Generator<void, Uint8Array<ArrayBuffer>> {
  let a = src, b = new Uint8Array(src.length);
  const dims = [nx, ny, nz], strides = [1, nx, nx * ny];
  for (let ax = 0; ax < 3; ax++) {
    const L = dims[ax], st = strides[ax];
    const p = ax === 0 ? 1 : 0, q = ax === 2 ? 1 : 2; // две другие оси
    for (let v2 = 0; v2 < dims[q]; v2++) {
      yield;
      for (let v1 = 0; v1 < dims[p]; v1++) {
      const base = v1 * strides[p] + v2 * strides[q];
      let cnt = 0;
      for (let d = 0; d <= Math.min(L - 1, r); d++) if (a[base + d * st]) cnt++;
      for (let pos = 0; pos < L; pos++) {
        b[base + pos * st] = cnt ? 1 : 0;
        const add = pos + r + 1, rem = pos - r;
        if (add < L && a[base + add * st]) cnt++;
        if (rem >= 0 && a[base + rem * st]) cnt--;
      }
      }
    }
    [a, b] = [b, a];
  }
  return a;
}

/** Подготовка 3D устарела: начата подготовка другого снимка */
const STALE = Symbol('stale');

export class VolumeRenderer {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private volTex: WebGLTexture | null = null;
  private maskTex: WebGLTexture | null = null;
  private idsTex: WebGLTexture | null = null;
  private hasLab = false;
  /** выбранный зуб по разметке (номер FDI), 0 — нет */
  selId = 0;
  jaw = 0;
  jawZ = 0;
  private tfTex: WebGLTexture;
  private vol: Volume | null = null;
  private lo = 0;
  private hi = 1;
  private dims: V3 = [1, 1, 1];
  private size: V3 = [1, 1, 1];
  mode: Mode3D = 'teeth';
  toothThr = 0;
  see = false;
  glass = 1;
  isolate = false;
  selection: ToothRegion | null = null;
  private lastInv: Float32Array | null = null;
  private phys: V3 = [1, 1, 1];
  preset: TFPreset = 'bone';
  iso = 0;
  win = { center: 0, width: 1 };
  clip: Clip = { min: [0, 0, 0], max: [1, 1, 1] };
  yaw = 0.55;
  pitch = 0.12;
  dist = 2.3;
  autoRotate = false;
  /** центр вращения (координаты бокса) и плавный переход к нему */
  target: V3 = [0, 0, 0];
  private goal: { target: V3; dist: number; yaw?: number; pitch?: number } | null = null;
  /** «Открыть рот»: текущий угол нижней челюсти (рад) и к какому идём */
  open = 0;
  private openGoal = 0;
  /** ось поворота нижней челюсти, мм: [y, z] */
  hinge: [number, number] = [0, 0];
  /** приглушение остальных зубов при выбранном: текущее значение 0..1 */
  private fade = 0;
  renderScale = 1;
  private interacting = 0;
  private dirty = true;
  private raf = 0;
  private lastT = 0;
  onFrame?: () => void;
  /** шейдер не собрался (узнаём уже после конструктора) — интерфейс прячет 3D */
  onFail?: () => void;
  private _ok: boolean;
  /** WebGL2 есть и шейдер собрался (ошибку сборки узнаём не сразу: компиляция идёт в фоне) */
  get ok() { return this._ok; }
  /** запись видео: размер кадра задан явно, обычный цикл не рисует */
  private forced: [number, number] | null = null;
  private recording = false;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) {
      this._ok = false;
      this.gl = null as unknown as WebGL2RenderingContext;
      this.prog = null as unknown as WebGLProgram;
      this.tfTex = null as unknown as WebGLTexture;
      return;
    }
    this._ok = true;
    this.gl = gl;
    this.prog = this.build();
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); // aPos привязан к 0 до линковки — спрашивать программу не нужно
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tfTex = gl.createTexture()!;
    const ro = new ResizeObserver(() => this.invalidate());
    ro.observe(canvas);
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /**
   * Компиляция шейдера трассировки лучей — самая долгая операция запуска (на телефоне — секунды).
   * Любой вопрос о статусе заставляет браузер ждать её синхронно, поэтому здесь только запускаем,
   * а готовность проверяем в ready(): с KHR_parallel_shader_compile — без ожидания, кадр за кадром.
   */
  private build(): WebGLProgram {
    const gl = this.gl;
    this.pex = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      this.shaders.push(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    return p;
  }
  private pex: { COMPLETION_STATUS_KHR: number } | null = null;
  private shaders: WebGLShader[] = [];
  private linked = false;
  /** Программа готова? wait — дождаться синхронно (снимок, видео: человек сам нажал кнопку) */
  private ready(wait: boolean): boolean {
    if (this.linked) return true;
    const gl = this.gl, p = this.prog;
    if (!wait && this.pex && !gl.getProgramParameter(p, this.pex.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = this.shaders.map((x) => gl.getShaderInfoLog(x)).filter(Boolean).join('\n') || gl.getProgramInfoLog(p);
      console.error('3D: шейдер не собрался', log);
      if (this._ok) { this._ok = false; this.onFail?.(); }
      return false;
    }
    for (const n of ['uVol', 'uTF', 'uInvVP', 'uRes', 'uSize', 'uClipMin', 'uClipMax', 'uTexel', 'uMode', 'uStep', 'uIso', 'uMetal', 'uWin', 'uRefStep', 'uTooth', 'uBoneLo', 'uEnamel', 'uSee', 'uGlass', 'uSelC', 'uSelA', 'uSelR', 'uIsolate', 'uMask', 'uIds', 'uHasLab', 'uSelId', 'uJaw', 'uJawZ', 'uOpen', 'uHinge', 'uFade']) {
      this.u[n] = gl.getUniformLocation(p, n);
    }
    for (const x of this.shaders) gl.deleteShader(x);
    this.shaders = [];
    this.linked = true;
    return true;
  }

  /** Загрузка объёма в GPU с уменьшением под выбранное качество */
  /** идёт подготовка 3D (setVolume): записывать видео нельзя — текстура меняется на ходу */
  private preparing = 0;
  get busy() { return this.preparing > 0; }
  /** номер последнего вызова setVolume: подготовка с устаревшим номером бросается на ближайшей уступке */
  private gen = 0;

  async setVolume(v: Volume, quality: Quality = 'normal', onProgress?: (f: number) => void) {
    if (!this.ok) return;
    this.recCtl?.abort(); // новый снимок — запись прежнего обрывается, два снимка в одно видео не попадут
    const gen = ++this.gen;
    this.preparing++;
    try {
      await this.prepareVolume(v, quality, gen, onProgress);
    } catch (e) {
      if (e !== STALE) throw e; // уже идёт подготовка другого снимка (или того же в другом качестве)
    } finally {
      this.preparing--;
      this.invalidate();
    }
  }

  /**
   * Подготовка идёт кусками (с уступками потоку), и пока она идёт, может начаться следующая —
   * новый снимок, другое качество. Поэтому всё считается в локальные переменные, а состояние
   * рендера (снимок, текстуры, размеры) меняется разом в конце, синхронно: иначе 3D собралось бы
   * из двух снимков (текстура от одного, разметка зубов от другого).
   */
  private async prepareVolume(v: Volume, quality: Quality, gen: number, onProgress?: (f: number) => void) {
    const gl = this.gl;
    const base = timeSlicer();
    const slice = { due: base.due, yield: async () => { await base.yield(); if (gen !== this.gen) throw STALE; } };
    const maxTex = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number;
    const target = Math.min(TARGET[quality], maxTex);
    const [nx, ny, nz] = v.dims;
    const f = Math.max(1, Math.max(nx, ny, nz) / target);
    const ox = Math.max(2, Math.round(nx / f)), oy = Math.max(2, Math.round(ny / f)), oz = Math.max(2, Math.round(nz / f));
    const lo = v.hu ? Math.max(v.min, -1024) : v.min;
    const hi = Math.max(lo + 1, v.max);
    const scale = 255 / (hi - lo);
    const out = new Uint8Array(ox * oy * oz);
    const fx = nx / ox, fy = ny / oy, fz = nz / oz;
    for (let k = 0; k < oz; k++) {
      const k0 = Math.floor(k * fz), k1 = Math.max(k0 + 1, Math.floor((k + 1) * fz));
      for (let j = 0; j < oy; j++) {
        const j0 = Math.floor(j * fy), j1 = Math.max(j0 + 1, Math.floor((j + 1) * fy));
        for (let i = 0; i < ox; i++) {
          const i0 = Math.floor(i * fx), i1 = Math.max(i0 + 1, Math.floor((i + 1) * fx));
          let s = 0, c = 0;
          for (let kk = k0; kk < k1; kk++) for (let jj = j0; jj < j1; jj++) {
            const base = (kk * ny + jj) * nx;
            for (let ii = i0; ii < i1; ii++) { s += v.data[base + ii]; c++; }
          }
          const val = (s / c - lo) * scale;
          out[(k * oy + j) * ox + i] = val < 0 ? 0 : val > 255 ? 255 : val;
        }
      }
      if (k % 12 === 0) onProgress?.(k / oz);
      if (slice.due()) await slice.yield();
    }
    const lab = await this.computeLabels(v, ox, oy, oz, slice);
    if (gen !== this.gen) return;
    // ---- дальше синхронно: всё состояние меняется разом ----
    this.vol = v;
    this.lo = lo;
    this.hi = hi;
    if (this.volTex) gl.deleteTexture(this.volTex);
    this.volTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.volTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, ox, oy, oz, 0, gl.RED, gl.UNSIGNED_BYTE, out);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    this.dims = [ox, oy, oz];
    this.uploadLabels(lab, ox, oy, oz);
    const a0 = anchors(v);
    const phys: V3 = [nx * v.spacing[0], ny * v.spacing[1], nz * v.spacing[2]];
    const m = Math.max(...phys);
    this.size = [phys[0] / m, phys[1] / m, phys[2] / m];
    this.phys = phys;
    this.open = this.openGoal = 0;
    this.hinge = [phys[1] * 0.85, phys[2] * 0.75];
    // по разметке зуб уже известен; порог нужен только для оттенка дентина
    this.toothThr = this.hasLab ? a0.dentin - (a0.enamel - a0.dentin) * 0.8 : a0.cortical + (a0.dentin - a0.cortical) * 0.55;
    const a = anchors(v);
    this.iso = a.cortical;
    this.updateTF();
    onProgress?.(1);
    this.invalidate();
  }

  /** Маска зубов, номера и ореол металла в разрешении 3D-текстуры (кусками) */
  private async computeLabels(v: Volume, ox: number, oy: number, oz: number, slice: ReturnType<typeof timeSlicer>) {
    const hasLab = !!v.labels;
    const occ = new Uint8Array(hasLab ? ox * oy * oz : 1);
    const ids = new Uint8Array(occ.length);
    if (v.labels) {
      const [nx, ny, nz] = v.dims;
      const metalThr = anchorsFromLabels(v, v.labels).metal;
      const metal = new Uint8Array(occ.length);
      const fx = nx / ox, fy = ny / oy, fz = nz / oz;
      for (let k = 0; k < oz; k++) {
        const k0 = Math.floor(k * fz), k1 = Math.max(k0 + 1, Math.floor((k + 1) * fz));
        if (slice.due()) await slice.yield();
        for (let j = 0; j < oy; j++) {
          const j0 = Math.floor(j * fy), j1 = Math.max(j0 + 1, Math.floor((j + 1) * fy));
          for (let i = 0; i < ox; i++) {
            const i0 = Math.floor(i * fx), i1 = Math.max(i0 + 1, Math.floor((i + 1) * fx));
            let s = 0, c = 0, id = 0, m = 0;
            for (let kk = k0; kk < k1; kk++) for (let jj = j0; jj < j1; jj++) for (let ii = i0; ii < i1; ii++) {
              const p = ii + nx * (jj + ny * kk);
              const l = v.labels[p];
              if (l) { s++; id = l; }
              if (v.data[p] >= metalThr) m = 1;
              c++;
            }
            const o = (k * oy + j) * ox + i;
            metal[o] = m;
            occ[o] = Math.round((s / c) * 255);
            ids[o] = id;
          }
        }
      }
      // номера «растекаются» на 2 вокселя наружу: на краях зуба (где маска ещё ≥ 0.5,
      // а ближайший воксель уже фон) номер известен — иначе скрытая челюсть оставляет крапинки
      const sx = 1, sy = ox, sz = ox * oy;
      for (let pass = 0; pass < 2; pass++) {
        const src = ids.slice();
        for (let k = 1; k < oz - 1; k++) for (let j = 1; j < oy - 1; j++) {
          if (j === 1 && slice.due()) await slice.yield();
          for (let i = 1; i < ox - 1; i++) {
          const o = (k * oy + j) * ox + i;
          if (src[o]) continue;
          const n = src[o + sx] || src[o - sx] || src[o + sy] || src[o - sy] || src[o + sz] || src[o - sz];
          if (n) ids[o] = n;
          }
        }
      }
      // Ореол металла (~4 мм): лучи-артефакты вокруг коронок ярче кости и закрывают их
      // «стеклом». Там, где нет зуба, пишем номер METAL_HALO — шейдер не рисует там кость.
      const rad = Math.max(1, Math.round(4 / (v.spacing[0] * fx)));
      const halo = await dilateBoxSliced(metal, ox, oy, oz, rad, slice);
      for (let o = 0; o < ids.length; o++) if (halo[o] && !ids[o]) ids[o] = METAL_HALO;
    }
    return { hasLab, occ, ids };
  }

  private uploadLabels({ hasLab, occ, ids }: { hasLab: boolean; occ: Uint8Array; ids: Uint8Array }, ox: number, oy: number, oz: number) {
    const gl = this.gl;
    const mk = (data: Uint8Array, filter: number, w: number, h: number, d: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, w, h, d, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, filter);
      for (const wr of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, wr, gl.CLAMP_TO_EDGE);
      return t;
    };
    for (const t of [this.maskTex, this.idsTex]) if (t) gl.deleteTexture(t);
    this.hasLab = hasLab;
    gl.activeTexture(gl.TEXTURE2);
    this.maskTex = this.hasLab ? mk(occ, gl.LINEAR, ox, oy, oz) : mk(occ, gl.NEAREST, 1, 1, 1);
    gl.activeTexture(gl.TEXTURE3);
    this.idsTex = this.hasLab ? mk(ids, gl.NEAREST, ox, oy, oz) : mk(ids, gl.NEAREST, 1, 1, 1);
  }

  private norm(v: number) { return (v - this.lo) / (this.hi - this.lo); }

  updateTF() {
    if (!this.vol || !this.ok) return;
    const gl = this.gl;
    const pts = tfPoints(this.preset, anchors(this.vol)).sort((x, y) => x[0] - y[0]);
    const lut = new Uint8Array(256 * 4);
    for (let t = 0; t < 256; t++) {
      const val = this.lo + (t / 255) * (this.hi - this.lo);
      let c: number[];
      if (val <= pts[0][0]) c = pts[0].slice(1);
      else if (val >= pts[pts.length - 1][0]) c = pts[pts.length - 1].slice(1);
      else {
        let i = 0;
        while (pts[i + 1][0] < val) i++;
        const f = (val - pts[i][0]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0]);
        c = [1, 2, 3, 4].map((q) => pts[i][q] + (pts[i + 1][q] - pts[i][q]) * f);
      }
      if (val <= pts[0][0]) c[3] = 0;
      for (let q = 0; q < 4; q++) lut[t * 4 + q] = Math.round(Math.min(1, Math.max(0, c[q])) * 255);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tfTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.invalidate();
  }

  setPreset(p: TFPreset) { this.preset = p; this.updateTF(); }
  setMode(m: Mode3D) { this.mode = m; if (m !== 'teeth') this.open = this.openGoal = 0; this.invalidate(); }
  setIso(v: number) { this.iso = v; this.invalidate(); }
  setWindow(center: number, width: number) { this.win = { center, width }; if (this.mode === 'mip') this.invalidate(); }
  setClip(c: Clip) { this.clip = c; this.invalidate(); }
  setToothThreshold(v: number) { this.toothThr = v; this.invalidate(); }
  setSee(on: boolean) { this.see = on; this.invalidate(); }
  setGlass(g: number) { this.glass = g; this.invalidate(); }
  setIsolate(on: boolean) { this.isolate = on; this.invalidate(); }
  setSelection(r: ToothRegion | null) { this.selection = r; if (!r) this.isolate = false; this.invalidate(); }

  /** мм → координаты бокса шейдера */
  private toBox(p: V3): V3 {
    const k = 1 / Math.max(...this.phys);
    return [(p[0] - this.phys[0] / 2) * k, (p[1] - this.phys[1] / 2) * k, (p[2] - this.phys[2] / 2) * k];
  }
  private fromBox(p: V3): V3 {
    const k = Math.max(...this.phys);
    return [p[0] * k + this.phys[0] / 2, p[1] * k + this.phys[1] / 2, p[2] * k + this.phys[2] / 2];
  }

  /** Луч из точки экрана (css-пиксели относительно канваса) в мм-координатах объёма */
  private ray(x: number, y: number): { ro: V3; rd: V3 } | null {
    if (!this.lastInv) return null;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const nx = (x / w) * 2 - 1, ny = 1 - (y / h) * 2;
    const tr = (z: number): V3 => {
      const m = this.lastInv!;
      const X = m[0] * nx + m[4] * ny + m[8] * z + m[12];
      const Y = m[1] * nx + m[5] * ny + m[9] * z + m[13];
      const Z = m[2] * nx + m[6] * ny + m[10] * z + m[14];
      const W = m[3] * nx + m[7] * ny + m[11] * z + m[15];
      return [X / W, Y / W, Z / W];
    };
    const a = this.fromBox(tr(-1)), b = this.fromBox(tr(1));
    return { ro: a, rd: norm(sub(b, a)) };
  }

  /** Первая точка луча с плотностью ≥ thr (мм) — с учётом обрезки и изоляции */
  march(ro: V3, rd: V3, thr: number, maxT = 1e9, inside?: (p: V3) => boolean): { p: V3; t: number; id: number } | null {
    const v = this.vol;
    if (!v) return null;
    const bmin: V3 = [0, 1, 2].map((i) => this.clip.min[i] * this.phys[i]) as V3;
    const bmax: V3 = [0, 1, 2].map((i) => this.clip.max[i] * this.phys[i]) as V3;
    if (this.open > 0) bmin[2] -= 1.1 * Math.sin(this.open) * Math.max(...this.phys);
    let t0 = 0, t1 = maxT;
    for (let i = 0; i < 3; i++) {
      const inv = 1 / (rd[i] || 1e-9);
      let a = (bmin[i] - ro[i]) * inv, b = (bmax[i] - ro[i]) * inv;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (t0 >= t1) return null;
    const step = Math.min(...v.spacing) * 0.6;
    const [nx, ny, nz] = v.dims;
    for (let t = t0; t <= t1; t += step) {
      const p = this.source([ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t]);
      if (!p) continue;
      const i = Math.floor(p[0] / v.spacing[0]), j = Math.floor(p[1] / v.spacing[1]), k = Math.floor(p[2] / v.spacing[2]);
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
      const q = i + nx * (j + ny * k);
      if (this.jaw && !this.hasLab && (this.jaw === 1 ? p[2] < this.jawZ : p[2] > this.jawZ)) continue;
      if (this.hasLab && v.labels) {
        const l = v.labels[q];
        if (l && this.jaw && (this.jaw === 1) !== (l < 30)) continue;
        if (l && this.isolate && this.selId && l !== this.selId) continue;
        if (l && (!inside || inside(p))) return { p, t, id: l };
      } else if (v.data[q] >= thr && (!inside || inside(p))) return { p, t, id: 0 };
    }
    return null;
  }

  /** Клик по 3D: точка на поверхности зуба (мм) */
  pick(x: number, y: number, thr = this.toothThr, inside?: (p: V3) => boolean): { p: V3; id: number } | null {
    const r = this.ray(x, y);
    if (!r) return null;
    const h = this.march(r.ro, r.rd, thr, 1e9, inside);
    return h ? { p: h.p, id: h.id } : null;
  }
  get labeled() { return this.hasLab; }
  /** Показать обе челюсти (0), только верхнюю (1) или нижнюю (2); zOcc — плоскость смыкания, мм */
  setJaw(j: number, zOcc: number) { this.jaw = j; this.jawZ = zOcc; this.invalidate(); }
  setSelId(id: number) { this.selId = id; if (!id && !this.selection) this.isolate = false; this.invalidate(); }

  /** Проекция точки (мм) на экран и признак видимости (не закрыта другим зубом) */
  project(p: V3, id = 0): { x: number; y: number; visible: boolean } | null {
    if (!this.lastVP) return null;
    p = this.shown(p, id);
    const b = this.toBox(p);
    const m = this.lastVP;
    const X = m[0] * b[0] + m[4] * b[1] + m[8] * b[2] + m[12];
    const Y = m[1] * b[0] + m[5] * b[1] + m[9] * b[2] + m[13];
    const W = m[3] * b[0] + m[7] * b[1] + m[11] * b[2] + m[15];
    if (W <= 0) return null;
    const x = ((X / W + 1) / 2) * this.canvas.clientWidth;
    const y = ((1 - Y / W) / 2) * this.canvas.clientHeight;
    const eye = this.fromBox(this.lastEye);
    const d = sub(p, eye);
    const dist = Math.hypot(...d);
    const hit = this.march(eye, norm(d), this.toothThr, dist);
    const visible = !hit || (this.hasLab && id ? hit.id === id : hit.t > dist - 7.5);
    return { x, y, visible };
  }
  get range() { return { lo: this.lo, hi: this.hi }; }

  orbit(dx: number, dy: number) {
    if (this.goal) { delete this.goal.yaw; delete this.goal.pitch; }
    this.yaw += dx * 0.008;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.008));
    this.poke();
  }
  zoom(f: number) { this.goal = null; this.dist = Math.max(0.35, Math.min(6, this.dist * f)); this.poke(); }
  /** Плавно навести камеру на точку (мм) или вернуть к центру */
  focus(p: V3 | null, dist?: number) {
    this.goal = { target: p ? this.toBox(this.shown(p)) : [0, 0, 0], dist: dist ?? this.dist };
    this.invalidate();
  }
  /**
   * Подлететь к точке (мм): камера смотрит на неё с направления dir (в плоскости xy, наружу от дуги)
   * и чуть сверху или снизу. instant — без анимации (если человек отключил движение в системе).
   */
  flyTo(p: V3, dist: number, dir: [number, number], pitch: number, instant = false) {
    const yaw = Math.atan2(dir[0], -dir[1]);
    const g = { target: this.toBox(this.shown(p)), dist, yaw, pitch };
    this.autoRotate = false;
    if (instant) { this.target = g.target; this.dist = dist; this.yaw = yaw; this.pitch = pitch; this.goal = null; this.invalidate(); return; }
    this.goal = g;
    this.invalidate();
  }
  /** Открыть или закрыть рот (плавно) */
  setOpen(on: boolean, instant = false) {
    this.openGoal = on ? 0.3 : 0;
    if (instant) this.open = this.openGoal;
    this.invalidate();
  }
  get mouthOpen() { return this.openGoal > 0; }
  /** Ось поворота нижней челюсти (мм) — у височно-нижнечелюстных суставов, за последними зубами и выше них */
  setHinge(y: number, z: number) { this.hinge = [y, z]; this.invalidate(); }

  /** Верхняя (неподвижная) часть в точке снимка: по разметке, иначе выше плоскости смыкания */
  private upperAt(p: V3): boolean {
    const v = this.vol!;
    if (this.hasLab && v.labels) {
      const i = Math.floor(p[0] / v.spacing[0]), j = Math.floor(p[1] / v.spacing[1]), k = Math.floor(p[2] / v.spacing[2]);
      const [nx, ny, nz] = v.dims;
      if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) {
        const l = v.labels[i + nx * (j + ny * k)];
        if (l) return l < 30;
      }
    }
    return p[2] >= this.jawZ;
  }
  /** Точка снимка для точки на экране (мм); null — щель между челюстями. Как S() в шейдере. */
  private source(p: V3): V3 | null {
    if (this.open <= 0 || this.upperAt(p)) return p;
    const c = Math.cos(this.open), s = Math.sin(this.open);
    const dy = p[1] - this.hinge[0], dz = p[2] - this.hinge[1];
    const q: V3 = [p[0], this.hinge[0] + dy * c + dz * s, this.hinge[1] - dy * s + dz * c];
    return this.upperAt(q) ? null : q;
  }
  /** Где точка снимка (мм) видна на экране: нижняя челюсть при открытом рте повёрнута */
  shown(p: V3, id = 0): V3 {
    if (this.open <= 0) return p;
    const lower = id ? id >= 30 && id < 100 : !this.upperAt(p);
    if (!lower) return p;
    const c = Math.cos(this.open), s = Math.sin(this.open);
    const dy = p[1] - this.hinge[0], dz = p[2] - this.hinge[1];
    return [p[0], this.hinge[0] + dy * c - dz * s, this.hinge[1] + dy * s + dz * c];
  }
  resetView() { this.yaw = 0.55; this.pitch = 0.12; this.dist = 2.3; this.target = [0, 0, 0]; this.goal = null; this.invalidate(); }
  /** Камера и рот прямо из прокрутки страницы (лендинг): ставим сразу, без плавного догона */
  pose(o: { yaw: number; pitch: number; dist: number; target?: V3 | null; open?: number }) {
    this.goal = null;
    this.yaw = o.yaw;
    this.pitch = o.pitch;
    this.dist = o.dist;
    if (o.target !== undefined) this.target = o.target ? this.toBox(o.target) : [0, 0, 0];
    if (o.open !== undefined) this.open = this.openGoal = o.open;
    this.poke();
  }
  /** Появление: модель подлетает и поворачивается к человеку (один раз, после загрузки) */
  intro() {
    const g = { target: [...this.target] as V3, dist: this.dist, yaw: this.yaw, pitch: this.pitch };
    this.yaw -= 1.1;
    this.pitch += 0.3;
    this.dist *= 1.45;
    this.goal = g;
    this.invalidate();
  }
  view(name: 'front' | 'left' | 'right' | 'top' | 'bottom') {
    const m = { front: [0, 0], right: [-Math.PI / 2, 0], left: [Math.PI / 2, 0], top: [0, 1.45], bottom: [0, -1.45] }[name];
    this.yaw = m[0]; this.pitch = m[1];
    this.invalidate();
  }
  /** Пометить «идёт взаимодействие» — рендер дешевле на короткое время */
  poke() { this.interacting = performance.now(); this.invalidate(); }
  invalidate() { this.dirty = true; }

  private loop(t: number) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = this.lastT ? Math.min(0.05, (t - this.lastT) / 1000) : 0;
    this.lastT = t;
    if (this.recording) return;
    if (this.autoRotate && this.vol) { this.yaw += dt * 0.35; this.dirty = true; }
    if (this.open !== this.openGoal) {
      const d = this.openGoal - this.open, k = 1 - Math.pow(0.004, dt || 0.016);
      this.open = Math.abs(d) < 2e-3 ? this.openGoal : this.open + d * k;
      this.interacting = t; this.dirty = true;
    }
    {
      const fg = !this.isolate && (this.selection || (this.hasLab && this.selId)) ? 1 : 0;
      if (this.fade !== fg) {
        const d = fg - this.fade;
        this.fade = Math.abs(d) < 0.02 ? fg : this.fade + Math.sign(d) * Math.min(Math.abs(d), (dt || 0.016) * 3.5);
        this.dirty = true;
      }
    }
    if (this.goal) {
      const g = this.goal, k = 1 - Math.pow(0.0015, dt || 0.016);
      let done = Math.abs(g.dist - this.dist) < 1e-3;
      this.dist += (g.dist - this.dist) * k;
      if (g.yaw !== undefined) {
        const dy = Math.atan2(Math.sin(g.yaw - this.yaw), Math.cos(g.yaw - this.yaw)); // кратчайший путь
        this.yaw += dy * k;
        if (Math.abs(dy) > 1e-3) done = false; else this.yaw = g.yaw;
      }
      if (g.pitch !== undefined) {
        this.pitch += (g.pitch - this.pitch) * k;
        if (Math.abs(g.pitch - this.pitch) > 1e-3) done = false; else this.pitch = g.pitch;
      }
      for (let i = 0; i < 3; i++) { this.target[i] += (g.target[i] - this.target[i]) * k; if (Math.abs(g.target[i] - this.target[i]) > 1e-3) done = false; }
      if (done) { this.target = [...g.target]; this.dist = g.dist; this.goal = null; }
      this.interacting = t; this.dirty = true;
    }
    // во время перетаскивания — грубее и быстрее; при автоповороте — почти полное качество
    if (this.autoRotate !== this.lastAuto) { this.lastAuto = this.autoRotate; this.dirty = true; }
    const moving = t - this.interacting < 180;
    if (!moving && this.wasMoving) { this.dirty = true; } // финальный кадр в полном качестве
    this.wasMoving = moving;
    if (moving || this.autoRotate) this.adapt(dt);
    if (this.dirty) { this.dirty = false; this.draw(moving ? 'fast' : this.autoRotate ? 'rotate' : 'full', false); this.onFrame?.(); }
  }
  /** Слабая видеокарта: при движении подбираем разрешение так, чтобы кадр укладывался в ~35 мс */
  private slow = 0;
  private adapt(dt: number) {
    if (!dt) return;
    const ms = dt * 1000;
    this.slow = this.slow * 0.8 + ms * 0.2;
    if (this.slow > 45 && this.renderScale > 0.45) { this.renderScale = Math.max(0.45, this.renderScale * 0.88); this.slow = 30; }
    else if (this.slow < 22 && this.renderScale < 1) { this.renderScale = Math.min(1, this.renderScale * 1.05); }
  }
  private wasMoving = false;
  private lastVP: Float32Array | null = null;
  private lastEye: V3 = [0, 0, 1];
  private lastAuto = false;

  draw(q: 'full' | 'rotate' | 'fast' = 'full', wait = true) {
    const fast = q === 'fast';
    // пока снимок готовится (кусками, с уступками потоку), текстуры и размеры — частью от прежнего:
    // такой кадр не рисуем, на холсте остаётся прежний; по готовности — invalidate()
    if (!this.ok || !this.vol || !this.volTex || this.preparing) return;
    if (!this.ready(wait)) { if (this.ok) this.dirty = true; return; } // шейдер ещё собирается — попробуем в следующем кадре
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // неподвижный кадр — всегда в полном разрешении; в движении — с поправкой на скорость видеокарты
    const s = q === 'full' ? 1 : (fast ? 0.6 : 0.85) * this.renderScale;
    const w = this.forced ? this.forced[0] : Math.max(2, Math.round(this.canvas.clientWidth * dpr * s));
    const h = this.forced ? this.forced[1] : Math.max(2, Math.round(this.canvas.clientHeight * dpr * s));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    const tg = this.target;
    const eye: V3 = [
      tg[0] + this.dist * Math.sin(this.yaw) * Math.cos(this.pitch),
      tg[1] - this.dist * Math.cos(this.yaw) * Math.cos(this.pitch),
      tg[2] + this.dist * Math.sin(this.pitch),
    ];
    const view = lookAt(eye, tg, [0, 0, 1]);
    const proj = perspective((30 * Math.PI) / 180, w / h, 0.05, 20);
    const vp = mul(proj, view);
    const inv = invert(vp);
    this.lastInv = inv;
    this.lastVP = vp;
    this.lastEye = eye;
    const maxDim = Math.max(...this.dims);
    const base = 1 / maxDim;
    const step = base * (fast ? 1.6 : q === 'rotate' ? 0.85 : 0.6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.volTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tfTex);
    gl.uniform1i(this.u.uVol, 0);
    gl.uniform1i(this.u.uTF, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.maskTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.idsTex);
    gl.uniform1i(this.u.uMask, 2);
    gl.uniform1i(this.u.uIds, 3);
    gl.uniform1f(this.u.uHasLab, this.hasLab ? 1 : 0);
    gl.uniform1f(this.u.uSelId, this.hasLab ? this.selId : 0);
    gl.uniform1f(this.u.uJaw, this.jaw);
    gl.uniform1f(this.u.uJawZ, (this.jawZ - this.phys[2] / 2) / Math.max(...this.phys));
    {
      const k = 1 / Math.max(...this.phys);
      gl.uniform1f(this.u.uOpen, this.mode === 'teeth' ? this.open : 0);
      gl.uniform2f(this.u.uHinge, (this.hinge[0] - this.phys[1] / 2) * k, (this.hinge[1] - this.phys[2] / 2) * k);
      gl.uniform1f(this.u.uFade, this.fade);
    }
    gl.uniformMatrix4fv(this.u.uInvVP, false, inv);
    gl.uniform2f(this.u.uRes, w, h);
    gl.uniform3f(this.u.uSize, ...this.size);
    gl.uniform3f(this.u.uClipMin, ...this.clip.min);
    gl.uniform3f(this.u.uClipMax, ...this.clip.max);
    gl.uniform3f(this.u.uTexel, 1 / this.dims[0], 1 / this.dims[1], 1 / this.dims[2]);
    gl.uniform1i(this.u.uMode, this.mode === 'dvr' ? 0 : this.mode === 'mip' ? 1 : this.mode === 'iso' ? 2 : 3);
    const an = anchors(this.vol);
    gl.uniform1f(this.u.uTooth, this.norm(this.toothThr));
    gl.uniform1f(this.u.uBoneLo, this.norm(an.bone - (an.cortical - an.bone) * 0.15));
    gl.uniform1f(this.u.uEnamel, this.norm(an.enamel * 0.92));
    gl.uniform1f(this.u.uSee, this.see ? 1 : 0);
    gl.uniform1f(this.u.uGlass, this.glass);
    gl.uniform1f(this.u.uIsolate, this.isolate && (this.selection || (this.hasLab && this.selId)) ? 1 : 0);
    {
      const s = this.selection;
      const k = 1 / Math.max(...this.phys);
      if (s) {
        gl.uniform3f(this.u.uSelC, ...this.toBox(s.c));
        gl.uniform3f(this.u.uSelA, ...s.axis);
        gl.uniform4f(this.u.uSelR, s.r * k, s.t0 * k, s.t1 * k, 1);
      } else {
        gl.uniform3f(this.u.uSelC, 9, 9, 9);
        gl.uniform3f(this.u.uSelA, 0, 0, 1);
        gl.uniform4f(this.u.uSelR, 0, 0, 0, 0);
      }
    }
    gl.uniform1f(this.u.uStep, step);
    gl.uniform1f(this.u.uRefStep, base);
    gl.uniform1f(this.u.uIso, this.norm(this.iso));
    gl.uniform1f(this.u.uMetal, this.norm(anchors(this.vol).metal));
    const lo = this.win.center - this.win.width / 2, hi = this.win.center + this.win.width / 2;
    gl.uniform2f(this.u.uWin, this.norm(lo), this.norm(hi));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** PNG текущего вида; null — 3D не работает (шейдер не собрался) */
  snapshot(): string | null {
    // снимок готовится: кадр не рисуется, буфер пуст — вызывающий возьмёт срез вместо 3D
    if (!this._ok || this.preparing || !this.ready(true)) return null;
    this.draw('full');
    return this.canvas.toDataURL('image/png');
  }
  /** Снимок с заданного вида (для отчёта): камера человека, затемнение и открытый рот не меняются */
  snapshotView(p: V3 | null, dist: number, dir: [number, number], pitch: number): string | null {
    // снимок готовится: кадр не рисуется, буфер пуст — вызывающий возьмёт срез вместо 3D
    if (!this._ok || this.preparing || !this.ready(true)) return null;
    const keep = { yaw: this.yaw, pitch: this.pitch, dist: this.dist, target: this.target, goal: this.goal, fade: this.fade, open: this.open };
    this.yaw = Math.atan2(dir[0], -dir[1]);
    this.pitch = pitch;
    this.dist = dist;
    this.open = 0;
    this.target = p ? this.toBox(p) : [0, 0, 0];
    this.fade = 0;
    this.draw('full');
    const url = this.canvas.toDataURL('image/png');
    Object.assign(this, keep);
    this.invalidate();
    return url;
  }

  /** Умеет ли браузер записать видео (WebCodecs или хотя бы MediaRecorder) */
  static canRecord(): boolean {
    return (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') || !!VolumeRenderer.recorderType();
  }
  /** Формат для запасного пути через MediaRecorder (null — не умеет) */
  private static recorderType(): string | null {
    if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
    for (const t of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4']) {
      if (MediaRecorder.isTypeSupported(t)) return t;
    }
    return null;
  }

  /**
   * Видео одного полного оборота вокруг снимка (длинная сторона 1280, фон background).
   * Основной путь — WebCodecs: каждый кадр рисуется в полном качестве и кодируется по очереди,
   * видео ровно 30 кадров/с при любой видеокарте. Запасной (Safari, старые браузеры) —
   * MediaRecorder в реальном времени. Всё на компьютере пользователя, в сеть ничего не уходит.
   * После записи камера и автоповорот возвращаются как были.
   */
  /** остановить идущую запись видео (новый снимок, закрытие) */
  private recCtl: AbortController | null = null;

  async recordTurn(o: { seconds: number; background: string; onProgress?: (p: number) => void; signal?: AbortSignal }): Promise<{ blob: Blob; ext: 'webm' | 'mp4' }> {
    if (!this.ok || !this.vol || !this.volTex) throw new Error('nothing to record');
    // дождаться сборки шейдера заранее: иначе она попадёт в замер первого кадра (ниже), и быстрая
    // видеокарта запишет видео в облегчённом качестве; не собрался — писать нечего
    if (!this.ready(true)) throw new Error('nothing to record');
    if (this.preparing) throw new Error('3D is still being prepared');
    if (this.recording || this.recCtl) throw new Error('already recording');
    const cancelled = () => new DOMException('Recording cancelled', 'AbortError');
    if (o.signal?.aborted) throw cancelled();
    // своя отмена: и кнопка «Стоп», и смена снимка (setVolume) останавливают запись
    const ctl = new AbortController();
    this.recCtl = ctl;
    const onOuter = () => ctl.abort();
    o.signal?.addEventListener('abort', onOuter, { once: true });
    const vol = this.vol;
    try {
      const cw = this.canvas.clientWidth || 16, ch = this.canvas.clientHeight || 9;
      const L = 1280, fps = 30;
      let W = cw >= ch ? L : Math.round((L * cw) / ch), H = cw >= ch ? Math.round((L * ch) / cw) : L;
      W = Math.max(2, W - (W % 2)); H = Math.max(2, H - (H % 2));
      const out = document.createElement('canvas');
      out.width = W; out.height = H;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      const codec = await pickWebmCodec(W, H, fps);
      const mrType = codec ? null : VolumeRenderer.recorderType();
      if (!codec && !mrType) throw new Error('video recording is not supported');
      if (ctl.signal.aborted || this.vol !== vol) throw cancelled();

      // незаконченные переходы (полёт к зубу, открытие рта, затемнение) — сразу в конечное состояние,
      // иначе всё видео застынет на полпути
      if (this.goal) {
        const g = this.goal;
        this.target = [...g.target]; this.dist = g.dist;
        if (g.yaw !== undefined) this.yaw = g.yaw;
        if (g.pitch !== undefined) this.pitch = g.pitch;
        this.goal = null;
      }
      this.open = this.openGoal;
      this.fade = !this.isolate && (this.selection || (this.hasLab && this.selId)) ? 1 : 0;

      const keep = { yaw: this.yaw, auto: this.autoRotate };
      this.autoRotate = false;
      this.recording = true;
      this.forced = [W, H];
      const paint = (p: number, q: 'full' | 'rotate') => {
        if (this.vol !== vol) throw cancelled();
        this.yaw = keep.yaw + p * Math.PI * 2;
        this.draw(q);
        ctx.fillStyle = o.background;
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(this.canvas, 0, 0, W, H);
        this.onFrame?.();
      };
      try {
        if (codec) {
          // слабая видеокарта: если кадр полного качества рисуется дольше ~¼ с, пишем в качестве
          // автоповорота — иначе 300 кадров займут минуты
          const t0 = performance.now();
          paint(0, 'full');
          const q = performance.now() - t0 > 250 ? 'rotate' : 'full';
          const blob = await encodeWebm(out, (p) => paint(p, q), { codec, seconds: o.seconds, fps, onProgress: o.onProgress, signal: ctl.signal });
          if (ctl.signal.aborted || this.vol !== vol) throw cancelled();
          return { blob, ext: 'webm' };
        }
        const blob = await recordRealtime(out, (p) => paint(p, 'rotate'), mrType!, { ...o, signal: ctl.signal });
        if (ctl.signal.aborted || this.vol !== vol) throw cancelled();
        return { blob, ext: mrType!.startsWith('video/mp4') ? 'mp4' : 'webm' };
      } finally {
        this.forced = null;
        this.recording = false;
        this.yaw = keep.yaw; // угол камеры от снимка не зависит — возвращаем всегда
        this.autoRotate = keep.auto;
        this.lastT = 0;
        this.invalidate();
      }
    } finally {
      o.signal?.removeEventListener('abort', onOuter);
      if (this.recCtl === ctl) this.recCtl = null;
    }
  }

  dispose() {
    this.recCtl?.abort();
    cancelAnimationFrame(this.raf);
    if (this.ok) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Запасной путь: MediaRecorder пишет холст в реальном времени, угол зависит от прошедшего времени */
function recordRealtime(out: HTMLCanvasElement, paint: (p: number) => void, type: string,
  o: { seconds: number; onProgress?: (p: number) => void; signal?: AbortSignal }): Promise<Blob> {
  const stream = out.captureStream(30);
  let rec: MediaRecorder;
  try { rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 }); }
  catch (e) { stream.getTracks().forEach((tr) => tr.stop()); return Promise.reject(e); }
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  return new Promise((resolve, reject) => {
    let t0 = 0, raf = 0, aborted = false, failed: unknown = null;
    rec.onstop = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((tr) => tr.stop());
      if (aborted) return reject(new DOMException('Recording cancelled', 'AbortError'));
      if (failed) return reject(failed);
      if (!chunks.length) return reject(new Error('empty video'));
      resolve(new Blob(chunks, { type: type.split(';')[0] }));
    };
    rec.onerror = () => { failed = new Error('MediaRecorder error'); if (rec.state !== 'inactive') rec.stop(); };
    const frame = (t: number) => {
      if (aborted || failed) return;
      if (!t0) t0 = t;
      const p = Math.min(1, (t - t0) / (o.seconds * 1000));
      try { paint(p); } catch (e) { failed = e; if (rec.state !== 'inactive') rec.stop(); return; }
      o.onProgress?.(p);
      if (p >= 1) { setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 150); return; } // последний кадр успевает попасть в поток
      raf = requestAnimationFrame(frame);
    };
    const stopAll = () => { aborted = true; if (rec.state !== 'inactive') rec.stop(); };
    o.signal?.addEventListener('abort', stopAll, { once: true });
    // вкладку свернули: кадры перестают рисоваться, а запись идёт по часам — оборот вышел бы рваным
    const onHide = () => { if (document.hidden) { failed = new Error('page hidden during recording'); if (rec.state !== 'inactive') rec.stop(); } };
    document.addEventListener('visibilitychange', onHide);
    rec.addEventListener('stop', () => { document.removeEventListener('visibilitychange', onHide); o.signal?.removeEventListener('abort', stopAll); });
    rec.start(1000);
    raf = requestAnimationFrame(frame);
  });
}
