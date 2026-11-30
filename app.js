// 表情アバター MVP
// - カメラ映像は端末内のみで処理（MediaPipe Face Landmarker / WASM）
// - blendshape（笑顔・まばたき・口の開き・眉）で Three.js の簡易3D顔を動かす
// - 笑顔になったらパチンコの当たり演出風：キラキラ＋虹色の大当たり演出
// - Jev（TypeSafe）は静止画1枚の判定層。未連携のため撮影と保存まで実装し、送信はしない
import * as THREE from 'three';
import { FaceLandmarker, FilesetResolver } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const video = $('cam');
const setStatus = (t) => { statusEl.textContent = t; };

/* ---------- Three.js 簡易アバター ---------- */
const wrap = $('avatar-wrap');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
wrap.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera3d = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
camera3d.position.set(0, 0, 6);

const headGroup = new THREE.Group();
scene.add(headGroup);
const skin = new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.7 });
const dark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5 });

const head = new THREE.Mesh(new THREE.SphereGeometry(1.5, 48, 32), skin);
head.scale.set(0.92, 1.05, 0.95);
headGroup.add(head);

function eye(side) {
  const g = new THREE.Group();
  const white = new THREE.Mesh(new THREE.SphereGeometry(0.21, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  white.scale.set(1, 1.15, 0.45);
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 14), dark);
  pupil.position.z = 0.14;
  g.add(white, pupil);
  g.position.set(0.55 * side, 0.28, 1.32);
  headGroup.add(g);
  return g;
}
function brow(side) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.06), dark);
  b.position.set(0.55 * side, 0.72, 1.38);
  b.rotation.z = -0.12 * side;
  headGroup.add(b);
  return b;
}
const eyeL = eye(-1), eyeR = eye(1);
const browL = brow(-1), browR = brow(1);

const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.34, 28, 18),
  new THREE.MeshStandardMaterial({ color: 0xb3543f, roughness: 0.6 }));
mouth.position.set(0, -0.62, 1.34);
mouth.scale.set(1, 0.28, 0.3);
headGroup.add(mouth);

scene.add(new THREE.AmbientLight(0xffffff, 0.9));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(2, 3, 4);
scene.add(key);

/* ---------- 大当たり演出用キラキラ（3Dパーティクル） ---------- */
const SPARKS = 320;
const sparkPos = new Float32Array(SPARKS * 3);
const sparkCol = new Float32Array(SPARKS * 3);
const sparkVel = new Float32Array(SPARKS * 3);
{
  const c = new THREE.Color();
  for (let i = 0; i < SPARKS; i++) {
    sparkPos[i * 3] = (Math.random() - 0.5) * 5;
    sparkPos[i * 3 + 1] = (Math.random() - 0.5) * 5;
    sparkPos[i * 3 + 2] = (Math.random() - 0.5) * 2 + 1;
    sparkVel[i * 3] = (Math.random() - 0.5) * 0.7;
    sparkVel[i * 3 + 1] = -Math.random() * 1.4 - 0.4;
    sparkVel[i * 3 + 2] = 0;
    c.setHSL(Math.random(), 1, 0.62);
    sparkCol[i * 3] = c.r; sparkCol[i * 3 + 1] = c.g; sparkCol[i * 3 + 2] = c.b;
  }
}
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
  size: 0.11, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
}));
sparks.visible = false;
scene.add(sparks);

function spawnDomSparkles() {
  const box = $('sparkles');
  if (!box || box.childElementCount > 10) return;
  const colors = ['#ff004c', '#ff8a00', '#ffee00', '#00e676', '#00b0ff', '#d500f9', '#ffffff'];
  for (let i = 0; i < 26; i++) {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.style.left = `${Math.random() * 96}%`;
    s.style.top = `${Math.random() * 22}%`;
    s.style.background = colors[i % colors.length];
    s.style.animationDuration = `${0.9 + Math.random() * 1.1}s`;
    s.style.animationDelay = `${Math.random() * 0.5}s`;
    box.appendChild(s);
    setTimeout(() => s.remove(), 2600);
  }
}

function resize() {
  const s = wrap.clientWidth || 320;
  renderer.setSize(s, s);
  camera3d.aspect = 1;
  camera3d.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

/* ---------- 表情の状態と反映 ---------- */
const expr = { smile: 0, blinkL: 0, blinkR: 0, jaw: 0, brow: 0 };
const smooth = { ...expr };
let headQuat = new THREE.Quaternion();
let celebrateUntil = 0;

function applyExpr(dt) {
  const k = 1 - Math.pow(0.0001, dt); // フレームレート非依存の平滑化（近似）
  for (const key2 of Object.keys(expr)) smooth[key2] += (expr[key2] - smooth[key2]) * Math.min(k, 1);
  eyeL.scale.y = Math.max(0.08, 1 - smooth.blinkL * 0.95);
  eyeR.scale.y = Math.max(0.08, 1 - smooth.blinkR * 0.95);
  browL.position.y = browR.position.y = 0.72 + smooth.brow * 0.22;
  mouth.scale.x = 0.8 + smooth.smile * 0.9;
  mouth.scale.y = 0.22 + smooth.jaw * 1.5 + smooth.smile * 0.12;
  headGroup.quaternion.slerp(headQuat, 0.35);
  $('m-smile').value = smooth.smile; $('v-smile').textContent = `${Math.round(smooth.smile * 100)}%`;
  $('m-blinkL').value = smooth.blinkL; $('v-blinkL').textContent = `${Math.round(smooth.blinkL * 100)}%`;
  $('m-blinkR').value = smooth.blinkR; $('v-blinkR').textContent = `${Math.round(smooth.blinkR * 100)}%`;
  $('m-jaw').value = smooth.jaw; $('v-jaw').textContent = `${Math.round(smooth.jaw * 100)}%`;
  $('m-brow').value = smooth.brow; $('v-brow').textContent = `${Math.round(smooth.brow * 100)}%`;
  // 笑顔が強くなったら大当たり演出。笑顔の間は延長され、終わると少しして止まる
  const now = performance.now();
  if (smooth.smile > 0.55) {
    if (now > celebrateUntil) spawnDomSparkles();
    celebrateUntil = now + 900;
  }
  const celebrating = now < celebrateUntil;
  $('celebrate').hidden = !celebrating;
  wrap.classList.toggle('celebrating', celebrating);
  sparks.visible = celebrating;
  if (celebrating) {
    const t = now / 1000;
    scene.background = new THREE.Color().setHSL((t * 0.7) % 1, 0.85, 0.32);
    key.color.setHSL((t * 0.9) % 1, 1, 0.65);
    const p = sparkGeo.attributes.position.array;
    for (let i = 0; i < SPARKS; i++) {
      p[i * 3] += sparkVel[i * 3] * dt;
      p[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
      if (p[i * 3 + 1] < -2.6) { p[i * 3 + 1] = 2.6; p[i * 3] = (Math.random() - 0.5) * 5; }
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparks.rotation.z = Math.sin(t * 2) * 0.08;
    const s = 1 + Math.sin(t * 10) * 0.03;
    headGroup.scale.set(s, s, s);
  } else {
    scene.background = null;
    key.color.set(0xffffff);
    headGroup.scale.set(1, 1, 1);
  }
}

let last = performance.now();
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  applyExpr(dt);
  renderer.render(scene, camera3d);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/* ---------- デモモード（カメラなしで動きを確認） ---------- */
let demo = false, demoT = 0;
$('btn-demo').addEventListener('click', () => {
  demo = !demo;
  $('btn-demo').textContent = demo ? 'デモ停止' : 'デモモード';
  setStatus(demo ? 'デモモード：自動で表情を動かしています' : 'デモ停止');
});
setInterval(() => {
  if (!demo) return;
  demoT += 0.12;
  expr.smile = Math.max(0, Math.sin(demoT * 0.9));
  expr.jaw = Math.max(0, Math.sin(demoT * 1.7 + 1)) ** 3;
  expr.blinkL = expr.blinkR = (Math.sin(demoT * 2.3) > 0.96) ? 1 : 0;
  expr.brow = Math.max(0, Math.sin(demoT * 0.6 + 2));
  headQuat.setFromEuler(new THREE.Euler(0.08 * Math.sin(demoT * 0.5), 0.35 * Math.sin(demoT * 0.7), 0));
}, 50);

/* ---------- カメラ＋MediaPipe ---------- */
let landmarker = null, running = false, lastVideoTime = -1;
$('btn-camera').addEventListener('click', async () => {
  if (running) return;
  try {
    setStatus('モデルを読み込み中…（初回は数秒かかります）');
    if (!landmarker) {
      const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO', numFaces: 1,
        outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
      });
      try {
        landmarker = await FaceLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch {
        // GPU delegate が使えない端末では CPU に落とす
        landmarker = await FaceLandmarker.createFromOptions(fileset, opts('CPU'));
      }
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    video.srcObject = stream;
    await video.play();
    running = true;
    demo = false;
    $('btn-shot').disabled = false;
    setStatus('トラッキング中：思いきり笑ってみてください。大当たり演出が出ます');
    const tick = () => {
      if (!running) return;
      if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        const res = landmarker.detectForVideo(video, performance.now());
        const bs = res?.faceBlendshapes?.[0]?.categories;
        if (bs) {
          const get = (n) => bs.find((c) => c.categoryName === n)?.score ?? 0;
          expr.smile = (get('mouthSmileLeft') + get('mouthSmileRight')) / 2;
          expr.blinkL = get('eyeBlinkLeft');
          expr.blinkR = get('eyeBlinkRight');
          expr.jaw = get('jawOpen');
          expr.brow = get('browInnerUp');
        }
        const m = res?.facialTransformationMatrixes?.[0]?.data;
        if (m) {
          const mat = new THREE.Matrix4().fromArray(m);
          headQuat.setFromRotationMatrix(mat);
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {
    console.error(e);
    setStatus('カメラまたはモデルを開始できませんでした。HTTPSのページで開いているか、カメラ許可を確認してください。デモモードでも動きは確認できます。');
  }
});

/* ---------- Jev判定用の静止画（送信はしない） ---------- */
$('btn-shot').addEventListener('click', () => {
  const c = document.createElement('canvas');
  c.width = video.videoWidth || 640; c.height = video.videoHeight || 480;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/png');
  $('shot-img').src = url;
  $('shot-download').href = url;
  $('jev-panel').hidden = false;
  setStatus('1枚撮りました。Jev連携までは端末内のみで扱います');
});

/* ---------- PWA ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
setStatus('「カメラを開始」か「デモモード」を押してください');
