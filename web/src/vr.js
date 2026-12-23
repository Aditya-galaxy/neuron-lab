// VR via WebXR (Quest browser, Vision Pro Safari, or Chrome + SteamVR/Link on a PC).
// The level that is open on screen is shown around you at a size you can walk in:
//   cortex 1 m = 350 µm · synapse 1 m = 1.4 µm · molecules 1 m = 40 nm (you stand inside the 20 nm cleft at ~0.5 m tall)
// Controllers: hold trigger to glide where you look; grip on the molecular level fires a vesicle.
import * as THREE from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';

export function setupVR(renderer, { current, onScale }) {
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  const rig = new THREE.Group(), cam = new THREE.PerspectiveCamera(70, 1, 0.02, 400);
  rig.add(cam);
  let view = null, gliding = 0;
  const dir = new THREE.Vector3();

  for (let i = 0; i < 2; i++) {
    const c = renderer.xr.getController(i);
    c.addEventListener('selectstart', () => gliding++);
    c.addEventListener('selectend', () => (gliding = Math.max(0, gliding - 1)));
    c.addEventListener('squeezestart', () => view?.onSelect?.());
    const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -0.6)]),
      new THREE.LineBasicMaterial({ color: 0x5dff8a, transparent: true, opacity: 0.6 }));
    c.add(ray); rig.add(c);
  }

  function place(v) {
    view = v;
    v.scene.add(rig);
    rig.position.copy(v.camera.position);
    // face the target, keeping the scene's own "up" as up
    rig.up.copy(v.camera.up); rig.lookAt(v.target); rig.rotateY(Math.PI); // Object3D.lookAt points +z; cameras look down -z
    rig.scale.setScalar(v.unitsPerMetre);
    onScale(v.level, v.unitsPerMetre);
  }

  renderer.xr.addEventListener('sessionstart', () => place(current()));
  renderer.xr.addEventListener('sessionend', () => { rig.removeFromParent(); view = null; onScale('', 0); });

  const btn = VRButton.createButton(renderer);
  btn.id = 'vrBtn';
  btn.removeAttribute('style'); // VRButton sets inline styles on load; ours live in style.css
  const onlyIfVR = () => btn.classList.toggle('no', !/^(ENTER|EXIT) VR$/.test(btn.textContent)); onlyIfVR(); // hidden until the browser says VR works
  new MutationObserver(() => { onlyIfVR(); if (btn.getAttribute('style')) { const d = btn.style.display; btn.removeAttribute('style'); if (d === 'none') btn.style.display = 'none'; } })
    .observe(btn, { attributes: true, attributeFilter: ['style'], childList: true });
  document.body.appendChild(btn);

  return {
    rig,
    render(scene, dt) {
      const v = current();
      if (!view || v.scene !== view.scene) place(v);
      if (gliding) { renderer.xr.getCamera().getWorldDirection(dir); rig.position.addScaledVector(dir, dt * 0.6 * v.unitsPerMetre); }
      renderer.render(scene, cam);
    },
  };
}
