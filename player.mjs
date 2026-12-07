import { parseDriveLink } from './drive.mjs';

const get = id => document.getElementById(id);
const video = get('video');
const player = get('player');
const controls = get('controls');
const seek = get('seek');
const status = get('status');
const input = get('drive-url');
const link = get('drive-link');
const play = get('play');
const mute = get('mute');
const volume = get('volume');
const speed = get('speed');
const fullscreen = get('fullscreen');
let current;
let sourceIndex = 0;
let ready = false;
let localSource;
const preview = get('preview');
const localButton = get('local-button');
const localFile = get('local-file');

function formatTime(value) {
  const seconds = Math.floor(value);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const clock = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes % 60).padStart(2, '0')}:${clock}` : `${minutes}:${clock}`;
}

function storageKey() {
  return `drive-player:position:${current.id}`;
}

function readPosition() {
  try {
    return Number(localStorage.getItem(storageKey())) || 0;
  } catch {
    return 0;
  }
}

function savePosition() {
  if (!ready || !Number.isFinite(video.currentTime)) return;
  try {
    localStorage.setItem(storageKey(), String(video.currentTime));
  } catch {
    // Storage may be unavailable in private or restricted browsing contexts.
  }
}

function renderTime() {
  seek.value = video.currentTime;
  get('elapsed').textContent = formatTime(video.currentTime);
  seek.setAttribute('aria-valuetext', get('elapsed').textContent);
}

function seekTo(time) {
  if (!ready) return;
  video.currentTime = Math.min(video.duration, Math.max(0, time));
  renderTime();
  savePosition();
}

async function togglePlayback() {
  if (!ready) return;
  if (!video.paused) {
    video.pause();
    return;
  }
  try {
    await video.play();
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = 'Playback could not start. Try Play again or open the file in Drive.';
  }
}

function changeVolume(level) {
  video.volume = Math.min(1, Math.max(0, level));
  video.muted = false;
}

function updateFullscreen() {
  fullscreen.textContent = document.fullscreenElement === player || player.classList.contains('expanded')
    ? 'Exit fullscreen' : 'Fullscreen';
}

async function toggleFullscreen() {
  if (!ready) return;
  if (document.fullscreenElement === player) {
    await document.exitFullscreen();
    return;
  }
  if (!player.classList.contains('expanded') && player.requestFullscreen) {
    try {
      await player.requestFullscreen();
      return;
    } catch {
      // Keep the custom controls visible when native fullscreen is unavailable.
    }
  }
  player.classList.toggle('expanded');
  updateFullscreen();
}

function loadSource() {
  video.src = current.sources[sourceIndex];
  video.load();
}

function showNativePlayer() {
  preview.hidden = true;
  preview.removeAttribute('src');
  localButton.hidden = true;
  video.hidden = false;
}

function clearLocalSource() {
  if (!localSource) return;
  URL.revokeObjectURL(localSource);
  localSource = undefined;
}

function loadVideo(value) {
  let next;
  try {
    next = parseDriveLink(value);
  } catch (error) {
    status.textContent = error.message === 'Invalid URL' ? 'Enter a Google Drive video link.' : error.message;
    return;
  }
  savePosition();
  ready = false;
  controls.disabled = true;
  video.pause();
  clearLocalSource();
  seek.value = 0;
  get('elapsed').textContent = '0:00';
  get('duration').textContent = '0:00';
  current = next;
  try {
    localStorage.setItem('drive-player:last-video', next.view);
  } catch {
    // Playback still works when storage is disabled.
  }
  sourceIndex = 0;
  link.href = current.view;
  link.hidden = false;
  showNativePlayer();
  localButton.hidden = false;
  get('empty').hidden = true;
  status.textContent = 'Loading video…';
  loadSource();
}

get('load-form').addEventListener('submit', event => {
  event.preventDefault();
  loadVideo(input.value);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
});

video.addEventListener('loadedmetadata', () => {
  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    status.textContent = 'This file has no seekable video. Try opening it in Drive.';
    return;
  }
  seek.max = video.duration;
  get('duration').textContent = formatTime(video.duration);
  const saved = readPosition();
  if (saved > 0) video.currentTime = Math.min(saved, video.duration);
  video.playbackRate = Number(speed.value);
  ready = true;
  controls.disabled = false;
  renderTime();
  status.textContent = saved > 0 ? `Resumed at ${formatTime(video.currentTime)}.` : 'Video ready.';
});

video.addEventListener('error', () => {
  if (!current) return;
  savePosition();
  ready = false;
  controls.disabled = true;
  if (!localSource && ++sourceIndex < current.sources.length) {
    loadSource();
    return;
  }
  const failedLocalFile = Boolean(localSource);
  clearLocalSource();
  const embed = new URL(current.view);
  embed.pathname = embed.pathname.replace(/\/view$/, '/preview');
  preview.src = embed.href;
  preview.hidden = false;
  video.hidden = true;
  localButton.hidden = false;
  status.textContent = failedLocalFile
    ? 'This browser could not play the selected file. Try an H.264 MP4.'
    : 'Drive preview is active. To use custom controls and save your place, download the video in Drive and choose the file here.';
});

for (const event of ['timeupdate', 'seeked', 'pause', 'ended']) {
  video.addEventListener(event, () => {
    if (!ready) return;
    renderTime();
    savePosition();
  });
}
for (const event of ['play', 'pause', 'ended']) {
  video.addEventListener(event, () => { play.textContent = video.paused ? 'Play' : 'Pause'; });
}
video.addEventListener('volumechange', () => {
  mute.textContent = video.muted ? 'Unmute' : 'Mute';
  volume.value = video.muted ? 0 : video.volume;
});

localButton.onclick = () => localFile.click();
localFile.onchange = () => {
  const file = localFile.files[0];
  localFile.value = '';
  if (!file || !current) return;
  savePosition();
  ready = false;
  controls.disabled = true;
  clearLocalSource();
  showNativePlayer();
  localSource = URL.createObjectURL(file);
  video.src = localSource;
  video.load();
  status.textContent = 'Loading video…';
};

window.addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePosition();
});
document.addEventListener('fullscreenchange', updateFullscreen);
play.onclick = video.onclick = togglePlayback;
get('back').onclick = () => seekTo(video.currentTime - 10);
get('ahead').onclick = () => seekTo(video.currentTime + 10);
seek.oninput = () => seekTo(Number(seek.value));
mute.onclick = () => { video.muted = !video.muted; };
volume.oninput = () => changeVolume(Number(volume.value));
speed.onchange = () => { video.playbackRate = Number(speed.value); };
fullscreen.onclick = toggleFullscreen;

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && player.classList.contains('expanded')) {
    player.classList.remove('expanded');
    updateFullscreen();
  }
  if (!ready || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest('input, select, textarea, button, a, [contenteditable]')) return;
  const actions = {
    ' ': togglePlayback,
    k: togglePlayback,
    ArrowLeft: () => seekTo(video.currentTime - 10),
    ArrowRight: () => seekTo(video.currentTime + 10),
    ArrowUp: () => changeVolume(video.volume + 0.05),
    ArrowDown: () => changeVolume(video.volume - 0.05),
    m: mute.onclick,
    f: toggleFullscreen,
  };
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (!Object.hasOwn(actions, key)) return;
  event.preventDefault();
  if (!event.repeat || key.startsWith('Arrow')) actions[key]();
});

let lastVideo;
try {
  lastVideo = localStorage.getItem('drive-player:last-video');
} catch {
  // A new link can still be entered when storage is disabled.
}
if (lastVideo) {
  input.value = lastVideo;
  loadVideo(lastVideo);
}
