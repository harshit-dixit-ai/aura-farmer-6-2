"use strict";

const $ = (selector) => document.querySelector(selector);
const cards = [...document.querySelectorAll(".move")];
const moves = {
  step: { name: "Shadow Step", cue: "Laser sweep", hint: "Shadow Step through the beam.", color: "#59def5", lines: ["Missed you by a pixel.", "Untouchable footwork."] },
  parry: { name: "Perfect Parry", cue: "Energy orb", hint: "Perfect Parry the incoming orb.", color: "#ba9aff", lines: ["Return to sender.", "That orb had a round trip."] },
  pose: { name: "Aura Pose", cue: "Camera flash", hint: "Aura Pose for the camera.", color: "#ffcf66", lines: ["That’s the cover shot.", "The camera loves you."] }
};
const moveIds = Object.keys(moves);
const misreads = {
  step: { parry: "That laser slipped right through your guard.", pose: "You posed for a laser pointer." },
  parry: { step: "Homing orb. It followed you.", pose: "The orb photobombed your pose." },
  pose: { step: "You dodged your own photoshoot.", parry: "You tried to parry a photograph." }
};
const ROUND_MS = 30000;
const actor = $("#actor");
const stage = $("#stage");
const live = $("#live");
const guide = $("#guide");
const canvas = $("#effects");
const ctx = canvas.getContext("2d");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const sprites = {};
for (const move of ["idle", ...moveIds]) {
  const img = new Image();
  img.src = move === "idle" ? "assets/farmer.webp" : "assets/farmer-" + move + ".webp";
  sprites[move] = img;
}

function saved(key, fallback) {
  try { return localStorage.getItem("aura-farmer." + key) ?? fallback; }
  catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem("aura-farmer." + key, String(value)); }
  catch { /* The game also works with storage disabled. */ }
}

let best = Math.max(0, Number(saved("best", 0)) || 0);
let sound = saved("sound", "on") !== "off";
let audio;
let phase = "idle";
let round = {};
let cue;
let bag = [];
let poseTimeout;
let feedbackTimeout;
let pausedAt = 0;
let guidePausedRun = false;
let sparks = [];
let width = 0;
let height = 0;
let actorX = 0;
let actorY = 0;
let nextBeat = 0;
let beat = 0;

function audioReady() {
  if (!sound) return;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    audio ??= new Context();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch { /* Audio is optional. */ }
}
function note(hz, duration, wave = "triangle", level = 0.035, delay = 0, endHz = hz) {
  if (!sound || !audio || audio.state !== "running") return;
  const start = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(hz, start);
  osc.frequency.exponentialRampToValueAtTime(endHz, start + duration);
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(level, start + .008);
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(start);
  osc.stop(start + duration + .01);
  osc.onended = () => { osc.disconnect(); gain.disconnect(); };
}
function soundUI() {
  $("#speaker").setAttribute("href", sound ? "#icon-sound" : "#icon-mute");
  $("#sound-label").textContent = sound ? "Sound on" : "Sound off";
  $("#sound").setAttribute("aria-pressed", String(sound));
}
function toggleSound() {
  sound = !sound;
  save("sound", sound ? "on" : "off");
  soundUI();
  if (sound) { audioReady(); note(480, .09); }
  else if (audio) audio.suspend().catch(() => {});
}

function digits(value) {
  const sign = value < 0 ? "−" : "";
  return sign + String(Math.abs(value)).padStart(5 - sign.length, "0");
}
function multiplier() { return Math.min(3, 1 + Math.floor(round.streak / 3) * .5); }
function updateScores() {
  $("#score").textContent = digits(round.score);
  $("#multiplier").textContent = "×" + multiplier().toFixed(1);
  $(".player-tag").textContent = round.streak >= 3 ? round.streak + " STREAK" : "P1";
  $("#best").textContent = digits(best);
}
function setClock(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const label = "00:" + String(seconds).padStart(2, "0");
  if ($("#time").textContent !== label) $("#time").textContent = label;
  $(".time-stat").classList.toggle("low", seconds <= 5);
}
function setPhase(next) {
  phase = next;
  stage.dataset.phase = phase;
  $("#intro").hidden = phase !== "idle";
  live.hidden = phase !== "playing" && phase !== "paused";
  $("#pause").hidden = phase !== "playing";
  $("#pause-panel").hidden = phase !== "paused";
  $("#result").hidden = phase !== "finished";
  $("#status").textContent = { idle: "Standby", playing: "Run active", paused: "Paused", finished: "Run complete" }[phase];
  cards.forEach(card => { card.disabled = phase === "paused" || phase === "finished"; });
}
function resetActor() {
  clearTimeout(poseTimeout);
  actor.removeAttribute("data-action");
  $("#fighter").src = sprites.idle.src;
  cards.forEach(card => card.classList.remove("pressed"));
}
function performMove(id) {
  resetActor();
  actor.dataset.action = id;
  $("#fighter").src = sprites[id].src;
  cards.find(card => card.dataset.move === id).classList.add("pressed");
  poseTimeout = setTimeout(resetActor, 740);
}
function floatWord(word, color) {
  const el = $("#feedback");
  clearTimeout(feedbackTimeout);
  el.classList.remove("show");
  void el.offsetWidth;
  el.textContent = word;
  el.style.color = color;
  el.classList.add("show");
  feedbackTimeout = setTimeout(() => el.classList.remove("show"), 1000);
}
function nextMove() {
  if (!bag.length) {
    bag = [...moveIds];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    if (cue?.id === bag[bag.length - 1]) [bag[0], bag[2]] = [bag[2], bag[0]];
  }
  return bag.pop();
}
function newCue(now) {
  const id = nextMove();
  const elapsed = now - round.start;
  const duration = Math.min(ROUND_MS - elapsed, 2400 - 650 * Math.min(1, elapsed / ROUND_MS));
  cue = { id, start: now, duration, answered: false, fraction: 0 };
  round.count++;
  live.classList.remove("resolved");
  live.style.setProperty("--cue-color", moves[id].color);
  $("#cue-count").textContent = "Cue " + String(round.count).padStart(2, "0");
  $("#cue-title").textContent = moves[id].cue;
  $("#cue-hint").textContent = moves[id].hint;
  $("#needle").style.left = "0%";
  note({ step: 294, parry: 370, pose: 440 }[id], .09, "triangle", .04);
}
function startRun() {
  if (guide.open || phase === "playing" || phase === "paused") return;
  audioReady();
  resetActor();
  clearTimeout(feedbackTimeout);
  $("#feedback").classList.remove("show");
  sparks = [];
  bag = [];
  cue = undefined;
  const now = performance.now();
  round = { start: now, score: 0, streak: 0, longest: 0, hits: 0, perfect: 0, count: 0 };
  nextBeat = now + 350;
  beat = 0;
  setPhase("playing");
  setClock(ROUND_MS);
  updateScores();
  newCue(now);
  note(220, .12); note(440, .14, "triangle", .04, .08);
}
function finish() {
  const record = round.score > best;
  if (record) { best = round.score; save("best", best); }
  $("#best").textContent = digits(best);
  $("#result-label").textContent = record ? "New personal best" : "Time’s up";
  $("#rank").textContent = round.score < 0 ? "Cringe magnet" : round.score < 550 ? "Rooftop rookie" : round.score < 1500 ? "Scene stealer" : round.score < 2800 ? "Aura icon" : "Aura legend";
  $("#final-score").textContent = round.score.toLocaleString();
  $("#result-stats").textContent = round.hits + " cool moves  ·  " + round.perfect + " perfect  ·  " + round.longest + " best streak";
  setPhase("finished");
  setClock(0);
  resetActor();
  if (round.hits) {
    actor.dataset.action = "pose";
    $("#fighter").src = sprites.pose.src;
  }
  const chord = round.score >= 0 ? [392, 494, 587, 784] : [330, 294, 247, 196];
  chord.forEach((hz, i) => note(hz, .22, "triangle", .045, i * .1));
}
function resolve(id, now) {
  if (cue.answered) return;
  cue.answered = true;
  const fraction = Math.min(1, Math.max(0, (now - cue.start) / cue.duration));
  cue.fraction = fraction;
  const correct = id === cue.id;
  const perfect = correct && fraction >= .5 && fraction <= .8;
  const points = correct ? (perfect ? 180 : 80) * multiplier() : id === null ? -35 : -65;
  const color = correct ? perfect ? "#ffdc7e" : "#c2fa43" : "#ff8597";
  const verdict = correct ? perfect ? "Perfect!" : "Cool move!" : id === null ? "Missed!" : "Cringe!";
  round.score += points;
  round.streak = correct ? round.streak + 1 : 0;
  round.longest = Math.max(round.longest, round.streak);
  if (correct) round.hits++;
  if (perfect) round.perfect++;
  updateScores();
  live.classList.add("resolved");
  live.style.setProperty("--verdict-color", color);
  $("#cue-title").textContent = verdict;
  const move = moves[cue.id];
  const miss = id === null ? "That was your moment." : misreads[cue.id][id];
  $("#cue-hint").textContent = correct ? move.lines[round.hits % move.lines.length] : miss;
  $("#needle").style.left = (fraction * 100) + "%";
  floatWord((points > 0 ? "+" : "−") + Math.abs(points) + " aura", color);
  burst(correct ? move.color : color, perfect ? 28 : 15);
  if (correct) {
    note(perfect ? 660 : 440, .13, "triangle", .055);
    note(perfect ? 990 : 587, .2, "triangle", .045, .07);
    if (round.streak % 3 === 0) note(1175, .22, "sine", .05, .16);
  } else {
    note(147, .23, "sawtooth", .023, 0, 73);
    stage.classList.remove("shake");
    void stage.offsetWidth;
    stage.classList.add("shake");
  }
}
function useMove(id) {
  if (guide.open) return;
  audioReady();
  if (phase === "idle") {
    performMove(id);
    floatWord(moves[id].name, moves[id].color);
    burst(moves[id].color, 16);
    note({ step: 392, parry: 523, pose: 659 }[id], .16);
    return;
  }
  if (phase !== "playing") return;
  const now = performance.now();
  advance(now);
  if (phase !== "playing" || cue.answered) return;
  performMove(id);
  resolve(id, now);
}
function pauseRun() {
  if (phase !== "playing") return false;
  const now = performance.now();
  advance(now);
  if (phase !== "playing") return false;
  pausedAt = now;
  setPhase("paused");
  return true;
}
function resumeRun() {
  if (phase !== "paused" || guide.open) return;
  const now = performance.now();
  const paused = now - pausedAt;
  round.start += paused;
  cue.start += paused;
  nextBeat = now + 350;
  setPhase("playing");
  audioReady();
}
function advance(now) {
  const left = ROUND_MS - (now - round.start);
  setClock(left);
  if (left <= 0) {
    if (!cue.answered) resolve(null, now);
    finish();
    return;
  }
  if (now >= cue.start + cue.duration) {
    if (!cue.answered) resolve(null, now);
    // Leave the final verdict visible if there isn't time for a fair last cue.
    if (left >= 1150) newCue(now);
  }
  if (!cue.answered) {
    cue.fraction = (now - cue.start) / cue.duration;
    $("#needle").style.left = (cue.fraction * 100) + "%";
  }
  if (now >= nextBeat) {
    const bassline = [98, 98, 147, 110, 98, 123, 147, 110];
    note(bassline[beat++ % bassline.length], .14, "triangle", .024);
    nextBeat = now + 410;
  }
}

function resize() {
  width = stage.clientWidth;
  height = stage.clientHeight;
  const scale = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const bounds = actor.getBoundingClientRect();
  const scene = stage.getBoundingClientRect();
  actorX = bounds.left - scene.left + bounds.width * .44;
  actorY = bounds.bottom - scene.top;
}
function burst(color, count) {
  if (reduceMotion.matches) return;
  const now = performance.now();
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 28 + Math.random() * 130;
    sparks.push({ x: actorX, y: actorY - height * .28, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25, start: now, color, size: 2 + Math.random() * 3 });
  }
}
function drawParticles(now) {
  if (reduceMotion.matches) return;
  for (let i = 0; i < 17; i++) {
    const t = (now / 2600 + i * .473) % 1;
    const x = actorX + Math.sin(i * 7.3 + t * 2) * (26 + (i % 6) * 7);
    const y = actorY - t * height * .53;
    ctx.globalAlpha = Math.sin(t * Math.PI) * .7;
    ctx.fillStyle = i % 4 ? "#cefc64" : "#fff6c4";
    ctx.fillRect(Math.round(x), Math.round(y), i % 5 ? 2 : 3, i % 5 ? 3 : 4);
  }
  sparks = sparks.filter(s => now - s.start < 750);
  for (const s of sparks) {
    const t = (now - s.start) / 1000;
    ctx.globalAlpha = Math.max(0, 1 - t / .75);
    ctx.fillStyle = s.color;
    ctx.fillRect(Math.round(s.x + s.vx * t), Math.round(s.y + s.vy * t + 80 * t * t), s.size, s.size);
  }
  ctx.globalAlpha = 1;
}
const cameraPixels = [
  "    ddddd       ", "   dgggggd   d  ", " ddddddddddddd  ", " dgggggggggggd  ",
  " dwwwddddggggd  ", " dggdppppdgggd  ", " dggdpwwpdgggd  ", " dggdppppdgggd  ",
  " dgggddddggggd  ", " ddddddddddddd  "
];
function drawCue(now) {
  if (phase !== "playing" || cue.answered) return;
  const p = cue.fraction;
  const bob = reduceMotion.matches ? 0 : Math.sin(now / 160) * 3;
  const x = actorX - width * .16 + p * width * .085;
  const y = actorY - height * .32 + bob;
  const color = moves[cue.id].color;
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.fillStyle = color;
  if (cue.id === "parry") {
    ctx.shadowColor = color; ctx.shadowBlur = 14;
    for (let i = 0; i < 3; i++) ctx.fillRect(-31 + i * 6, -6 + i * 5, 16 + i * 2, 2);
    ctx.fillStyle = "#7344d2";
    ctx.fillRect(-9, -12, 17, 24); ctx.fillRect(-13, -8, 25, 16);
    ctx.fillStyle = color; ctx.fillRect(-8, -8, 14, 15);
    ctx.fillStyle = "#f2eaff"; ctx.fillRect(-5, -6, 7, 6);
  } else if (cue.id === "step") {
    ctx.fillStyle = "#172a42"; ctx.fillRect(-19,-8,32,17);
    ctx.fillStyle = "#78a6c9"; ctx.fillRect(-13,-13,21,7); ctx.fillRect(-23,-3,9,7);
    ctx.fillStyle = "#d0faff"; ctx.fillRect(7,-4,7,8);
    ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 10;
    ctx.fillRect(14,-2,Math.max(4,(actorX - x - 12) * p),4);
    ctx.globalAlpha = .42; ctx.fillRect(16,0,actorX - x + 20,1);
  } else {
    const palette = { d: "#302540", g: "#f3bc56", p: "#815497", w: "#fff4ce" };
    const size = width < 500 ? 2 : 3;
    cameraPixels.forEach((row, ry) => [...row].forEach((pixel, rx) => {
      if (pixel !== " ") { ctx.fillStyle = palette[pixel]; ctx.fillRect((rx - 8) * size, (ry - 5) * size, size, size); }
    }));
    if (p > .48) {
      ctx.fillStyle = "#fff2ae"; ctx.fillRect(10,-26,3,10); ctx.fillRect(6,-22,11,3);
    }
  }
  ctx.restore();
}
function frame(now) {
  if (phase === "playing") advance(now);
  ctx.clearRect(0, 0, width, height);
  if (phase !== "paused" && !guide.open) {
    drawParticles(now);
    drawCue(now);
  }
  requestAnimationFrame(frame);
}

$("#start").addEventListener("click", startRun);
$("#replay").addEventListener("click", startRun);
$("#sound").addEventListener("click", toggleSound);
$("#pause").addEventListener("click", () => { if (pauseRun()) $("#resume").focus(); });
$("#resume").addEventListener("click", resumeRun);
cards.forEach(card => card.addEventListener("click", () => useMove(card.dataset.move)));
$("#help").addEventListener("click", () => {
  guidePausedRun = pauseRun();
  guide.showModal();
});
$("#close-guide").addEventListener("click", () => guide.close());
$("#got-it").addEventListener("click", () => guide.close());
guide.addEventListener("click", event => { if (event.target === guide) guide.close(); });
guide.addEventListener("close", () => {
  if (guidePausedRun && !document.hidden) resumeRun();
  guidePausedRun = false;
});
document.addEventListener("visibilitychange", () => { if (document.hidden) pauseRun(); });
document.addEventListener("keydown", event => {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || guide.open) return;
  const isButton = event.target.closest("button");
  const key = event.key.toLowerCase();
  if (["1","2","3"].includes(key)) { event.preventDefault(); useMove(moveIds[Number(key) - 1]); }
  else if (key === "m") { event.preventDefault(); toggleSound(); }
  else if (key === "escape" || key === "p") {
    if (phase === "playing") { event.preventDefault(); pauseRun(); }
    else if (phase === "paused") { event.preventDefault(); resumeRun(); }
  } else if (key === "enter" && (!isButton || isButton.hidden || isButton.dataset.move && phase === "idle" || ["start","replay","resume"].includes(isButton.id))) {
    event.preventDefault();
    if (phase === "paused") resumeRun(); else startRun();
  }
});
$("#cue-title").setAttribute("aria-live", "polite");
$("#best").textContent = digits(best);
soundUI();
new ResizeObserver(resize).observe(stage);
resize();
requestAnimationFrame(frame);
