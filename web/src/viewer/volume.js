// Ray-marched volume rendering of up to 4 channels (8-bit textures, windowed in the shader).
// Modes: 0 = maximum-intensity projection (MIP, the usual for fluorescence), 1 = translucent volume (front-to-back).
// The box is sized by the physical voxel size, so anisotropic stacks look right.
import * as THREE from 'three';

export const MAXC = 4;

const vert = /* glsl */ `
  out vec3 vPos; flat out vec3 vCam;
  void main() {
    vPos = position;
    vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const frag = /* glsl */ `
  precision highp float; precision highp sampler3D;
  in vec3 vPos; flat in vec3 vCam;
  out vec4 outColor;
  uniform sampler3D u0, u1, u2, u3;
  uniform vec3 uColor[4]; uniform vec2 uWin[4]; uniform float uOn[4];
  uniform float uGamma, uDensity, uQuality, uBright; uniform int uMode;
  uniform vec3 uShape, uBoxMin, uBoxMax;
  float win(float v, int c) { float s = uWin[c].y - uWin[c].x; s = abs(s) < 1e-5 ? 1e-5 : s; return pow(clamp((v - uWin[c].x) / s, 0.0, 1.0), uGamma); }
  vec4 samp(vec3 p) { return vec4(texture(u0, p).r, texture(u1, p).r, texture(u2, p).r, texture(u3, p).r); }
  vec3 tex(vec3 p) { return vec3(p.x + 0.5, 0.5 - p.y, p.z + 0.5); } // image row 0 at the top
  void main() {
    vec3 dir = normalize(vPos - vCam);
    vec3 bmin = uBoxMin - 0.5, bmax = uBoxMax - 0.5;
    vec3 inv = 1.0 / dir;
    // crop box in object space (y flipped like the texture)
    vec3 lo = vec3(bmin.x, -bmax.y, bmin.z), hi = vec3(bmax.x, -bmin.y, bmax.z);
    vec3 t0 = (lo - vCam) * inv, t1 = (hi - vCam) * inv;
    vec3 tn = min(t0, t1), tf = max(t0, t1);
    float tmin = max(max(tn.x, tn.y), max(tn.z, 0.0)), tmax = min(min(tf.x, tf.y), tf.z);
    if (tmax <= tmin) discard;
    float stepLen = 1.0 / (max(max(uShape.x, uShape.y), uShape.z) * uQuality);
    int n = int(min((tmax - tmin) / stepLen, 2048.0));
    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    vec3 p = vCam + dir * (tmin + jitter * stepLen), dp = dir * stepLen;
    if (uMode == 0) {
      vec4 m = vec4(0.0);
      for (int i = 0; i < 2048; i++) { if (i >= n) break; m = max(m, samp(tex(p))); p += dp; }
      vec3 col = vec3(0.0);
      for (int c = 0; c < 4; c++) col += uOn[c] * uColor[c] * win(m[c], c);
      col *= uBright;
      outColor = vec4(col, clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
    } else {
      vec4 acc = vec4(0.0);
      float k = uDensity * stepLen * max(max(uShape.x, uShape.y), uShape.z) * 0.05;
      for (int i = 0; i < 2048; i++) {
        if (i >= n || acc.a > 0.98) break;
        vec4 s = samp(tex(p)); vec3 col = vec3(0.0); float a = 0.0;
        for (int c = 0; c < 4; c++) { float w = uOn[c] * win(s[c], c); col += uColor[c] * w; a += w; }
        a = 1.0 - exp(-a * k);
        acc.rgb += (1.0 - acc.a) * col * uBright * a; acc.a += (1.0 - acc.a) * a;
        p += dp;
      }
      outColor = acc;
    }
  }`;

export function createVolume() {
  const blank = new THREE.Data3DTexture(new Uint8Array(1), 1, 1, 1); blank.format = THREE.RedFormat; blank.needsUpdate = true;
  const uniforms = {
    u0: { value: blank }, u1: { value: blank }, u2: { value: blank }, u3: { value: blank },
    uColor: { value: Array.from({ length: MAXC }, () => new THREE.Color(1, 1, 1)) },
    uWin: { value: Array.from({ length: MAXC }, () => new THREE.Vector2(0, 1)) },
    uOn: { value: [0, 0, 0, 0] },
    uGamma: { value: 1 }, uDensity: { value: 1 }, uQuality: { value: 1 }, uBright: { value: 1 }, uMode: { value: 0 },
    uShape: { value: new THREE.Vector3(1, 1, 1) }, uBoxMin: { value: new THREE.Vector3(0, 0, 0) }, uBoxMax: { value: new THREE.Vector3(1, 1, 1) },
  };
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: frag, uniforms, side: THREE.BackSide, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x5a6660, transparent: true, opacity: 0.7 }));
  mesh.add(outline);
  // crosshair through the selected voxel, in object space
  const crossG = new THREE.BufferGeometry(); crossG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18), 3));
  const cross = new THREE.LineSegments(crossG, new THREE.LineBasicMaterial({ color: 0x5dff8a, depthTest: false, transparent: true, opacity: 0.85 }));
  cross.renderOrder = 5; mesh.add(cross);
  const group = new THREE.Group(); group.add(mesh);
  let textures = [];

  return {
    group, mesh, uniforms,
    /** vols: [{tex8: Uint8Array}] in z,y,x order; shape [Z,Y,X]; voxel µm [z,y,x] */
    setData(vols, shape, voxel) {
      textures.forEach((t) => t.dispose());
      const [Z, Y, X] = shape;
      textures = vols.map((v) => { const t = new THREE.Data3DTexture(v, X, Y, Z); t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
        t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; });
      for (let c = 0; c < MAXC; c++) uniforms['u' + c].value = textures[c] || blank;
      uniforms.uShape.value.set(X, Y, Z);
      const ext = [X * voxel[2], Y * voxel[1], Z * voxel[0]], m = Math.max(...ext);
      mesh.scale.set(ext[0] / m, ext[1] / m, ext[2] / m);
      return m; // µm per scene unit
    },
    setChannel(c, { on, color, win }) {
      uniforms.uOn.value[c] = on ? 1 : 0; uniforms.uColor.value[c].set(color); uniforms.uWin.value[c].set(win[0], win[1]);
    },
    setCrop(min, max) { uniforms.uBoxMin.value.set(min[0], min[1], min[2]); uniforms.uBoxMax.value.set(max[0], max[1], max[2]); }, // x, y, z in 0..1
    /** crosshair at voxel (z, y, x) */
    setCross(z, y, x, shape) {
      const [Z, Y, X] = shape, px = (x + 0.5) / X - 0.5, py = 0.5 - (y + 0.5) / Y, pz = (z + 0.5) / Z - 0.5, a = crossG.attributes.position.array;
      a.set([-0.5, py, pz, 0.5, py, pz, px, -0.5, pz, px, 0.5, pz, px, py, -0.5, px, py, 0.5]); crossG.attributes.position.needsUpdate = true;
    },
    showCross(v) { cross.visible = v; },
  };
}
