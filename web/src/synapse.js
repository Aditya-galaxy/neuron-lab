// Synapse zoom: one real synapse from MICrONS in a ~4 µm cube.
// Real electron-microscope sections (8 nm/pixel, 40 nm apart) + 3D surfaces rebuilt from the segmentation.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const ROLE = { PRE: 0, POST: 1, NEIGHBOUR: 2, CLEFT: 3 };
const COLORS = { pre: new THREE.Color('#ffb04d'), post: new THREE.Color('#47c8ff'), cleft: new THREE.Color('#ff2d6f'), cleftOther: new THREE.Color('#b3364f'), neighbour: new THREE.Color('#c9cdc8') };

export function createSynapseView(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070808);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.01, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.enabled = false;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334044, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(3, 4, 6); scene.add(key);
  const fill = new THREE.DirectionalLight(0xaaccff, 0.6); fill.position.set(-4, -2, -3); scene.add(fill);

  const group = new THREE.Group(); group.scale.set(1, -1, 1); scene.add(group);
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0); // keep the half that rises toward the viewer
  const st = { active: false, info: null, section: 0, cut: true, showNeighbours: true, emPlane: null, meshes: [] };

  function clear() {
    for (const o of [...group.children]) { group.remove(o); o.geometry?.dispose(); o.material?.map?.dispose?.(); o.material?.uniforms?.map?.value?.dispose(); o.material?.dispose?.(); }
    st.meshes = []; st.cleft = null;
  }

  async function open(keyName) {
    clear();
    const info = await (await fetch(`/data/synapses/${keyName}.json`)).json();
    const buf = await (await fetch(`/data/synapses/${keyName}.bin`)).arrayBuffer();
    st.info = info;
    const dv = new DataView(buf); let off = 0;
    const count = dv.getUint32(off, true); off += 4;
    for (let m = 0; m < count; m++) {
      const role = dv.getUint32(off, true), lo = dv.getUint32(off + 4, true), hi = dv.getUint32(off + 8, true), nv = dv.getUint32(off + 12, true), nf = dv.getUint32(off + 16, true);
      off += 20;
      const pos = new Float32Array(buf.slice(off, off + nv * 12)); off += nv * 12;
      const idx = new Uint32Array(buf.slice(off, off + nf * 12)); off += nf * 12;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeVertexNormals();
      const isThisCleft = role === ROLE.CLEFT && (hi & (1 << 8)) !== 0; // flag bit 40 of the id
      let mat;
      if (role === ROLE.PRE) mat = new THREE.MeshStandardMaterial({ color: COLORS.pre, roughness: 0.45, metalness: 0.05 });
      else if (role === ROLE.POST) mat = new THREE.MeshStandardMaterial({ color: COLORS.post, roughness: 0.45, metalness: 0.05 });
      else if (role === ROLE.CLEFT) mat = isThisCleft
        ? new THREE.MeshStandardMaterial({ color: COLORS.cleft, emissive: COLORS.cleft, emissiveIntensity: 1.2, roughness: 0.35, transparent: true, opacity: 0.9, depthTest: false }) // x-ray: it sits sandwiched between the two cells
        : new THREE.MeshStandardMaterial({ color: COLORS.cleftOther, emissive: COLORS.cleftOther, emissiveIntensity: 0.15, roughness: 0.6, transparent: true, opacity: 0.4, depthWrite: false });
      else {
        const c = COLORS.neighbour.clone().offsetHSL(0, 0, ((lo % 97) / 97 - 0.5) * 0.25);
        mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, transparent: true, opacity: 0.07, depthWrite: false });
      }
      mat.side = THREE.DoubleSide; mat.clippingPlanes = isThisCleft ? [] : [clip]; // never cut away the synapse we came to see
      const mesh = new THREE.Mesh(g, mat); mesh.userData = { role, isThisCleft };
      mesh.renderOrder = isThisCleft ? 10 : role === ROLE.NEIGHBOUR ? 2 : 0;
      group.add(mesh); st.meshes.push(mesh);
      if (isThisCleft) st.cleft = mesh;
    }
    // EM sections: atlas of n slices stacked vertically
    const tex = await new THREE.TextureLoader().loadAsync(`/data/synapses/${keyName}_em.jpg`);
    tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; // keep slices from bleeding into each other
    const E = info.em, w = (E.w * E.nm_per_px) / 1000, h = (E.h * E.nm_per_px) / 1000;
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, idx: { value: 0 }, n: { value: E.n }, opacity: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D map; uniform float idx, n, opacity; varying vec2 vUv;
        void main(){ float v = texture2D(map, vec2(vUv.x, (idx + clamp(vUv.y, 0.002, 0.998)) / n)).r; gl_FragColor = vec4(vec3(v), opacity); }`,
      side: THREE.DoubleSide, transparent: true,
    });
    st.emPlane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    st.emPlane.position.set(E.origin_um[0] + w / 2, E.origin_um[1] + h / 2, 0);
    st.emPlane.userData.E = E;
    group.add(st.emPlane);
    // 500 nm scale bar
    const y = E.origin_um[1] + h + 0.15;
    const bar = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(E.origin_um[0], y, 0), new THREE.Vector3(E.origin_um[0] + 0.5, y, 0)]), new THREE.LineBasicMaterial({ color: 0xbfc7c2 }));
    group.add(bar);

    setSection(Math.floor(E.n / 2));
    applyVisibility();
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    camera.position.set(3.2, 2.4, 7.4); controls.target.set(0, 0, 0); controls.update();
    renderer.localClippingEnabled = true;
    st.active = true; controls.enabled = true;
    return info;
  }

  function setSection(i) {
    const E = st.emPlane.userData.E;
    st.section = Math.max(0, Math.min(E.n - 1, Math.round(i)));
    const z = E.origin_um[2] + (st.section + 0.5) * (E.dz_nm / 1000);
    st.emPlane.position.z = z; st.emPlane.material.uniforms.idx.value = st.section;
    clip.constant = st.cut ? -z + 0.001 : 1e6;
    return { i: st.section, n: E.n, zNm: Math.round((z) * 1000) };
  }
  function applyVisibility() {
    for (const m of st.meshes) if (m.userData.role === ROLE.NEIGHBOUR) m.visible = st.showNeighbours;
  }
  function tick(time) { if (st.cleft) st.cleft.material.emissiveIntensity = 0.9 + 0.8 * (0.5 + 0.5 * Math.sin(time * 3)); }
  function close() { st.active = false; controls.enabled = false; renderer.localClippingEnabled = false; }
  function resize() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }

  return {
    scene, camera, controls, st, open, close, resize, setSection, tick,
    setCut(v) { st.cut = v; setSection(st.section); },
    setNeighbours(v) { st.showNeighbours = v; applyVisibility(); },
    setEM(v) { if (st.emPlane) st.emPlane.visible = v; },
  };
}
