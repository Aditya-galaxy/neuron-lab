// Webcam hand control (runs locally: MediaPipe wasm + model are served from /mediapipe).
//   one hand pinching (thumb + index) and moving  -> orbit the cortex
//   both hands pinching, spread / squeeze          -> zoom in / out
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import * as THREE from 'three';

let landmarker, stream, running = false, raf = 0, lastVideoTime = -1;
let prevOne = null, prevTwo = null;
const sph = new THREE.Spherical(), off = new THREE.Vector3(), Y_UP = new THREE.Vector3(0, 1, 0);

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function pinch(lm) {
  const size = d(lm[0], lm[9]);
  return d(lm[4], lm[8]) < 0.38 * size ? { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 } : null;
}

export async function startHands({ getView, toast }) {
  if (!landmarker) {
    toast('Loading hand tracking…', 2000);
    const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    landmarker = await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/mediapipe/hand_landmarker.task', delegate: 'GPU' },
      runningMode: 'VIDEO', numHands: 2,
    });
  }
  const video = document.getElementById('cam');
  stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
  video.srcObject = stream; await video.play();
  const canvas = document.getElementById('handCanvas'), ctx = canvas.getContext('2d');
  canvas.width = 640; canvas.height = 480;
  running = true;
  toast('Hands on: pinch and move to rotate, pinch with both hands to zoom', 3500);

  const loop = () => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    const res = landmarker.detectForVideo(video, performance.now());
    ctx.clearRect(0, 0, 640, 480);
    const { camera, controls, min, max } = getView();
    const pinches = [];
    for (const lm of res.landmarks || []) {
      const p = pinch(lm); if (p) pinches.push(p);
      ctx.fillStyle = p ? '#5dff8a' : 'rgba(255,255,255,.8)';
      for (const q of lm) { ctx.beginPath(); ctx.arc(q.x * 640, q.y * 480, 4, 0, 7); ctx.fill(); }
    }
    if (pinches.length === 1) {
      const p = pinches[0];
      if (prevOne) {
        // video is mirrored on screen, so raw x moving down = hand moving right for the user
        const dx = -(p.x - prevOne.x), dy = p.y - prevOne.y;
        // orbit in the camera's own up frame (the molecule view is z-up), as OrbitControls does
        const q = new THREE.Quaternion().setFromUnitVectors(camera.up, Y_UP), qi = q.clone().invert();
        off.subVectors(camera.position, controls.target).applyQuaternion(q); sph.setFromVector3(off);
        sph.theta -= dx * Math.PI * 2.2; sph.phi = THREE.MathUtils.clamp(sph.phi - dy * Math.PI * 1.6, 0.05, Math.PI - 0.05);
        off.setFromSpherical(sph).applyQuaternion(qi); camera.position.copy(controls.target).add(off);
      }
      prevOne = p; prevTwo = null;
    } else if (pinches.length === 2) {
      const dist = d(pinches[0], pinches[1]);
      if (prevTwo) {
        off.subVectors(camera.position, controls.target);
        const len = THREE.MathUtils.clamp(off.length() * (prevTwo / dist), min, max);
        camera.position.copy(controls.target).add(off.setLength(len));
      }
      prevTwo = dist; prevOne = null;
    } else { prevOne = prevTwo = null; }
  };
  loop();
}

export function stopHands() {
  running = false; cancelAnimationFrame(raf);
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
}
