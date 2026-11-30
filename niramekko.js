// くまの わらっちゃおう！（試作 / Phase 1）
// 笑顔判定は MediaPipe Face Landmarker（端末内処理のみ、映像は送信しない）。
// 開始前に真顔を3秒測って基準にし、基準+マージンを0.3秒持続したら「笑った」判定。
import { FaceLandmarker, FilesetResolver } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';

const $ = (id) => document.getElementById(id);
const statusEl = $('status'), scoreEl = $('score'), video = $('selfview');
const bear = $('bear'), celebrateEl = $('celebrate'), celebrateText = $('celebrate-text');

let mode = 'laugh';           // 'laugh' = わらっちゃおう / 'stare' = にらめっこ
let running = false, demo = false;
let landmarker = null, stream = null, rafId = null, lastVideoTime = -1;
let baseline = 0.12, smileNow = 0, facePresent = false;
let smileSince = null, celebrating = false;
let laughCount = 0, stareStart = null, stareBest = 0, faceTimer = null, demoTimer = null;
let audioCtx = null;

// ---------- くまの変顔（パーツ差し替え方式の試作） ----------
const FACES = {
  normal:  { pl: [112,142], pr: [188,142], mouth: 'M128 200 Q150 216 172 200', tongue: false, cheek: 20, browY: 0, happy: false },
  cross:   { pl: [122,142], pr: [178,142], mouth: 'M130 202 Q150 210 170 202', tongue: true,  cheek: 20, browY: -4, happy: false },
  bigmouth:{ pl: [112,138], pr: [188,138], mouth: 'M118 196 Q150 246 182 196 Q150 214 118 196 Z', tongue: false, cheek: 20, browY: -8, happy: false, mouthFill: '#7a3b2e' },
  puff:    { pl: [112,142], pr: [188,142], mouth: 'M142 204 Q150 198 158 204', tongue: false, cheek: 30, browY: 2, happy: false },
  wink:    { pl: [112,142], pr: [188,142], mouth: 'M126 198 Q152 220 176 202', tongue: true, cheek: 20, browY: 0, happy: false, winkR: true },
  happy:   { pl: [112,142], pr: [188,142], mouth: 'M120 196 Q150 232 180 196', tongue: false, cheek: 24, browY: -4, happy: true },
};
const FUNNY = ['cross', 'bigmouth', 'puff', 'wink'];

function setFace(name) {
  const f = FACES[name]; if (!f) return;
  const pl = $('pupilL'), pr = $('pupilR');
  pl.setAttribute('cx', f.pl[0]); pl.setAttribute('cy', f.pl[1]);
  pr.setAttribute('cx', f.pr[0]); pr.setAttribute('cy', f.pr[1]);
  const showEyes = !f.happy;
  pl.style.display = showEyes ? '' : 'none'; pr.style.display = showEyes ? '' : 'none';
  $('eyeHappyL').style.display = f.happy ? '' : 'none';
  $('eyeHappyR').style.display = f.happy ? '' : 'none';
  if (f.winkR) { pr.style.display = 'none'; $('eyeHappyR').style.display = ''; }
  const mouth = $('mouth');
  mouth.setAttribute('d', f.mouth);
  mouth.setAttribute('fill', f.mouthFill || 'none');
  $('tongue').style.display = f.tongue ? '' : 'none';
  $('cheekL').setAttribute('r', f.cheek); $('cheekR').setAttribute('r', f.cheek);
  $('browL').setAttribute('transform', `translate(0 ${f.browY})`);
  $('browR').setAttribute('transform', `translate(0 ${f.browY})`);
}

// ---------- 音（WebAudioの簡単な効果音） ----------
function beep(freq, dur = 0.12, type = 'square', vol = 0.06, when = 0) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime + when;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + dur);
}
const popSound = () => beep(300 + Math.random() * 500, 0.09, 'square', 0.05);
const fanfare = () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.22, 'triangle', 0.09, i * 0.11));

// ---------- 演出 ----------
function sparkles(n = 26) {
  const chars = ['⭐', '✨', '🌟', '💖'];
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div');
    s.className = 'spark'; s.textContent = chars[i % chars.length];
    s.style.left = Math.random() * 96 + 'vw'; s.style.top = '-40px';
    s.style.animationDelay = (Math.random() * 0.5) + 's';
    document.body.appendChild(s); setTimeout(() => s.remove(), 2400);
  }
}
function celebrate(text) {
  celebrating = true;
  celebrateText.textContent = text;
  celebrateEl.classList.add('show'); bear.classList.add('bounce');
  setFace('happy'); sparkles(); fanfare();
  setTimeout(() => { celebrateEl.classList.remove('show'); bear.classList.remove('bounce'); celebrating = false; }, 2600);
}

// ---------- 笑顔スコア ----------
function smileScore(cats) {
  const m = {};
  for (const c of cats || []) m[c.categoryName] = c.score;
  const smile = ((m.mouthSmileLeft || 0) + (m.mouthSmileRight || 0)) / 2;
  const cheek = ((m.cheekSquintLeft || 0) + (m.cheekSquintRight || 0)) / 2;
  return smile * 0.7 + cheek * 0.3;
}
const isSmiling = () => smileNow > Math.max(baseline + 0.22, 0.42);

// ---------- ゲーム進行 ----------
function cycleFace() {
  if (!running || celebrating) return;
  setFace(FUNNY[Math.floor(Math.random() * FUNNY.length)]);
  popSound();
}
function updateScore() {
  if (mode === 'laugh') scoreEl.textContent = laughCount > 0 ? `わらった かず： ${laughCount} かい` : '';
  else if (stareBest > 0) scoreEl.textContent = `いちばん がんばった： ${stareBest.toFixed(1)} びょう`;
}
function onSmileStart() {
  if (celebrating) return;
  if (mode === 'laugh') {
    laughCount++; updateScore();
    statusEl.textContent = 'わらっちゃった！ すごい！';
    celebrate('大当たり！');
  } else if (stareStart) {
    const sec = (performance.now() - stareStart) / 1000;
    stareBest = Math.max(stareBest, sec); stareStart = null; updateScore();
    statusEl.textContent = `${sec.toFixed(1)}びょう がんばった！`;
    celebrate(`${sec.toFixed(1)}びょう！`);
    setTimeout(() => { if (running && mode === 'stare') { stareStart = performance.now(); statusEl.textContent = 'もういちど！ まがお してね'; } }, 2800);
  }
}
function tickSmile() {
  if (!running || demo) return;
  if (facePresent && isSmiling()) {
    if (!smileSince) smileSince = performance.now();
    else if (performance.now() - smileSince > 300 && !celebrating) { onSmileStart(); smileSince = null; }
  } else smileSince = null;
  if (mode === 'stare' && stareStart && facePresent && !celebrating) {
    const sec = (performance.now() - stareStart) / 1000;
    statusEl.textContent = `${sec.toFixed(1)} びょう… まがお キープ！`;
  }
}

// ---------- カメラ＋推論ループ ----------
async function initLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
  });
  try { landmarker = await FaceLandmarker.createFromOptions(fileset, opts('GPU')); }
  catch { landmarker = await FaceLandmarker.createFromOptions(fileset, opts('CPU')); }
}
function loop() {
  if (!running) return;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const res = landmarker.detectForVideo(video, performance.now());
    const cats = res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories;
    facePresent = !!cats;
    smileNow = cats ? smileScore(cats) : 0;
    if (!facePresent && !celebrating) statusEl.textContent = 'おかおを みせてね';
  }
  tickSmile();
  rafId = requestAnimationFrame(loop);
}

// ---------- 開始／終了 ----------
async function calibrate() {
  statusEl.textContent = 'まがおの れんしゅう…（3びょう）';
  setFace('normal');
  const samples = [];
  const t0 = performance.now();
  await new Promise((resolve) => {
    const iv = setInterval(() => {
      if (facePresent) samples.push(smileNow);
      if (performance.now() - t0 > 3000) { clearInterval(iv); resolve(); }
    }, 120);
  });
  if (samples.length >= 5) baseline = samples.reduce((a, b) => a + b, 0) / samples.length;
}

async function start(useDemo) {
  demo = useDemo;
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  $('btn-start').style.display = 'none'; $('btn-demo').style.display = 'none'; $('btn-stop').style.display = '';
  laughCount = 0; stareBest = 0; updateScore();
  try {
    if (!demo) {
      statusEl.textContent = 'カメラの じゅんびちゅう…';
      if (!landmarker) await initLandmarker();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 }, audio: false });
      video.srcObject = stream; video.style.display = '';
      await video.play();
      running = true; loop();
      await calibrate();
    } else {
      running = true; baseline = 0.12;
      demoTimer = setInterval(() => { // デモ：数秒ごとに笑ったことにする
        if (!celebrating) { smileNow = 0.9; facePresent = true; onSmileStart(); }
      }, 6000);
    }
  } catch (e) {
    statusEl.textContent = 'カメラが つかえなかった… デモで ためしてね';
    stop(); return;
  }
  statusEl.textContent = mode === 'laugh' ? 'くまさんが へんがお するよ！' : 'にらめっこ！ わらったら おわり';
  if (mode === 'stare') stareStart = performance.now();
  cycleFace();
  faceTimer = setInterval(cycleFace, 2200);
}
function stop() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  if (faceTimer) clearInterval(faceTimer);
  if (demoTimer) clearInterval(demoTimer);
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.style.display = 'none'; setFace('normal');
  $('btn-start').style.display = ''; $('btn-demo').style.display = ''; $('btn-stop').style.display = 'none';
  statusEl.textContent = '「はじめる」を おしてね';
}

$('btn-start').addEventListener('click', () => start(false));
$('btn-demo').addEventListener('click', () => start(true));
$('btn-stop').addEventListener('click', stop);
$('mode-laugh').addEventListener('click', () => { mode = 'laugh'; $('mode-laugh').classList.add('on'); $('mode-stare').classList.remove('on'); stareStart = null; updateScore(); });
$('mode-stare').addEventListener('click', () => { mode = 'stare'; $('mode-stare').classList.add('on'); $('mode-laugh').classList.remove('on'); if (running) stareStart = performance.now(); updateScore(); });
