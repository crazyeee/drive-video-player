import { driveMediaUrl, parseDriveLink } from './drive.mjs';

const get = id => document.getElementById(id);
const video = get('video');
const player = get('player');
const controls = get('controls');
const seek = get('seek');
const volume = get('volume');
const status = get('status');
const input = get('drive-url');
const link = get('drive-link');
const menu = get('playback-menu');
const preview = get('preview');
const settings = get('settings');
const keyInput = get('api-key');
const qualities = ['360p', '480p', '720p', '1080p'];
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const storagePrefix = 'drive-player:';
let apiKey = read('api-key') || '';
let current;
let ready = false;
let originalHeight = 0;
let qualityLinks = {};
let quality = 'original';
let pending;
let rate = 1;
let theater = false;
let lastTap;
let hideTimer;
let flashTimer;
let rippleAnimation;
let dragging = false;
let keyboardNavigation = false;

function read(key) {
  try {
    return localStorage.getItem(storagePrefix + key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(storagePrefix + key);
    else localStorage.setItem(storagePrefix + key, value);
    return true;
  } catch {
    return false;
  }
}

function readJSON(key, fallback) {
  try {
    return JSON.parse(read(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function formatTime(value) {
  const seconds = Math.floor(Math.max(0, value));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const clock = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes % 60).padStart(2, '0')}:${clock}` : `${minutes}:${clock}`;
}

function position(id) {
  const value = Number(read(`position:${id}`));
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function savePosition() {
  if (ready && Number.isFinite(video.currentTime)) write(`position:${current.id}`, video.currentTime);
}

function updateHistory(duration) {
  const history = readJSON('history', []);
  const entry = history.find(item => item.id === current.id);
  write('history', JSON.stringify([
    { id: current.id, url: current.view, duration: duration ?? entry?.duration ?? 0 },
    ...history.filter(item => item.id !== current.id),
  ].slice(0, 30)));
}

function renderHistory() {
  const list = get('history-list');
  list.replaceChildren();
  const history = readJSON('history', []);
  if (!history.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Recently opened videos will appear here.';
    list.append(empty);
  }
  for (const { id, url, duration } of history) {
    const item = document.createElement('button');
    const title = document.createElement('span');
    const clock = document.createElement('small');
    const progress = document.createElement('progress');
    const saved = position(id);
    item.className = 'history-item';
    item.type = 'button';
    title.textContent = url.replace(/^https:\/\//, '');
    item.title = url;
    clock.textContent = duration ? `${formatTime(saved)} / ${formatTime(duration)}` : formatTime(saved);
    progress.max = duration || 1;
    progress.value = Math.min(saved, progress.max);
    progress.setAttribute('aria-label', 'Playback progress');
    item.append(title, clock, progress);
    item.onclick = () => {
      get('history').close();
      input.value = url;
      loadVideo(url, true);
      player.focus({ preventScroll: true });
    };
    list.append(item);
  }
}

function setIcon(button, icon, label) {
  button.querySelector('use').setAttribute('href', `#i-${icon}`);
  button.setAttribute('aria-label', label);
  button.title = label;
}

function flash(icon, message) {
  const toast = get('flash');
  toast.querySelector('use').setAttribute('href', `#i-${icon}`);
  toast.querySelector('span').textContent = message;
  toast.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { toast.hidden = true; }, 650);
}

function showControls() {
  player.classList.remove('controls-hidden');
  clearTimeout(hideTimer);
  if (!ready || video.paused) return;
  hideTimer = setTimeout(() => {
    const hovered = matchMedia('(hover: hover)').matches && controls.matches(':hover');
    const keyboardFocus = keyboardNavigation && controls.contains(document.activeElement);
    if (!dragging && menu.hidden && !hovered && !keyboardFocus) {
      player.classList.add('controls-hidden');
    }
  }, 2500);
}

function toggleDisclosure(button, panel, open) {
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
}

function setMenu(open) {
  toggleDisclosure(get('playback-settings'), menu, open);
  if (!open) {
    toggleDisclosure(get('speed-toggle'), get('speed-menu'), false);
    toggleDisclosure(get('quality-toggle'), get('quality-menu'), false);
    toggleDisclosure(get('add-quality'), get('quality-form'), false);
    get('quality-status').textContent = '';
  }
  showControls();
}

function renderTime() {
  seek.value = video.currentTime;
  get('elapsed').textContent = formatTime(video.currentTime);
  seek.setAttribute('aria-valuetext', get('elapsed').textContent);
  get('played').style.width = `${Math.min(100, video.currentTime / video.duration * 100)}%`;
}

function renderBuffered() {
  const track = get('buffered');
  track.replaceChildren();
  if (!ready) return;
  for (let index = 0; index < video.buffered.length; index++) {
    const segment = document.createElement('span');
    const start = video.buffered.start(index);
    const end = video.buffered.end(index);
    segment.style.left = `${start / video.duration * 100}%`;
    segment.style.width = `${(end - start) / video.duration * 100}%`;
    track.append(segment);
  }
}

function seekTo(time) {
  if (!ready) return;
  video.currentTime = Math.min(video.duration, Math.max(0, time));
  renderTime();
  savePosition();
}

function skip(seconds) {
  if (!ready) return;
  seekTo(video.currentTime + seconds);
  flash(seconds < 0 ? 'back' : 'ahead', seconds < 0 ? '−10s' : '+10s');
  showControls();
}

async function startPlayback() {
  try {
    await video.play();
  } catch (error) {
    if (error.name === 'NotAllowedError') status.textContent = 'Press Play to continue.';
    else if (error.name !== 'AbortError') status.textContent = 'Playback could not start. Try Play again.';
  }
}

function togglePlayback() {
  if (!ready) return;
  if (video.paused) startPlayback();
  else video.pause();
}

function changeVolume(level) {
  video.volume = Math.min(1, Math.max(0, level));
  video.muted = false;
  flash('volume', `${Math.round(video.volume * 100)}%`);
}

function toggleMute() {
  video.muted = !video.muted;
  flash(video.muted ? 'mute' : 'volume', video.muted ? 'Muted' : `${Math.round(video.volume * 100)}%`);
}

function updateFullscreen() {
  const active = document.fullscreenElement === player || player.classList.contains('expanded');
  setIcon(get('fullscreen'), active ? 'exitfull' : 'full', active ? 'Exit fullscreen' : 'Fullscreen');
}

async function toggleFullscreen() {
  if (document.fullscreenElement === player) {
    await document.exitFullscreen();
    return;
  }
  if (!player.classList.contains('expanded') && player.requestFullscreen) {
    try {
      await player.requestFullscreen();
      return;
    } catch {
      // Use the expanded stage on devices without element fullscreen.
    }
  }
  player.classList.toggle('expanded');
  updateFullscreen();
}

function toggleTheater() {
  theater = document.body.classList.toggle('theater');
  get('theater').setAttribute('aria-pressed', String(theater));
}

async function togglePiP() {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (video.requestPictureInPicture) await video.requestPictureInPicture();
    else video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
  } catch {
    flash('pip', 'Picture-in-picture unavailable');
  }
}

function qualityTitle() {
  if (quality === 'original') return originalHeight ? `${originalHeight}p (Original)` : 'Original';
  const height = video.videoHeight;
  return ready && height && quality !== `${height}p` ? `${height}p (${quality} link)` : quality;
}

function renderQuality() {
  get('quality-label').textContent = qualityTitle();
  const options = get('quality-options');
  options.replaceChildren();
  for (const option of ['original', ...qualities.filter(value => qualityLinks[value])]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu-row';
    button.setAttribute('aria-pressed', String(option === quality));
    button.textContent = option === 'original'
      ? (originalHeight ? `${originalHeight}p (Original)` : 'Original')
      : option === quality ? qualityTitle() : `${option} link`;
    button.onclick = () => {
      if (option !== quality) switchQuality(option);
      setMenu(false);
      player.focus({ preventScroll: true });
    };
    options.append(button);
  }
}

function leavePreview() {
  preview.hidden = true;
  preview.removeAttribute('src');
  get('preview-bar').hidden = true;
  get('data-saver').setAttribute('aria-checked', 'false');
}

function loadSource(option, time, autoplay, fallback, message) {
  const source = option === 'original' ? current : parseDriveLink(qualityLinks[option]);
  pending = { time, autoplay, fallback, message };
  quality = option;
  ready = false;
  controls.disabled = true;
  video.pause();
  video.hidden = false;
  get('empty').hidden = true;
  status.textContent = 'Loading video…';
  renderQuality();
  renderBuffered();
  video.src = driveMediaUrl(source, apiKey);
  video.load();
}

function loadVideo(value, autoplay = false) {
  let next;
  try {
    next = parseDriveLink(value);
  } catch {
    status.textContent = 'Enter a link to a Google Drive video file.';
    return false;
  }
  savePosition();
  leavePreview();
  setMenu(false);
  current = next;
  originalHeight = 0;
  get('quality-form').reset();
  qualityLinks = readJSON(`quality:${current.id}`, {});
  write('last-video', next.view);
  updateHistory();
  link.href = next.view;
  link.hidden = false;
  loadSource('original', position(current.id), autoplay);
  return true;
}

function switchQuality(option) {
  if (!ready) return;
  const time = video.currentTime;
  const autoplay = !video.paused;
  const fallback = quality;
  savePosition();
  loadSource(option, time, autoplay, fallback);
}

function enablePreview() {
  if (!ready) return;
  savePosition();
  setMenu(false);
  ready = false;
  pending = undefined;
  controls.disabled = true;
  video.removeAttribute('src');
  video.load();
  video.hidden = true;
  const url = new URL(current.view);
  url.pathname = url.pathname.replace(/\/view$/, '/preview');
  preview.src = url.href;
  preview.hidden = false;
  get('preview-bar').hidden = false;
  get('data-saver').setAttribute('aria-checked', 'true');
  status.textContent = 'Drive preview is active.';
  get('return-native').focus();
}

get('return-native').onclick = () => {
  leavePreview();
  loadSource(quality, position(current.id), false, quality === 'original' ? undefined : 'original');
  player.focus({ preventScroll: true });
};

get('load-form').onsubmit = event => {
  event.preventDefault();
  if (loadVideo(input.value)) player.focus({ preventScroll: true });
};

video.addEventListener('loadedmetadata', () => {
  if (!pending) return;
  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    handleSourceError();
    return;
  }
  const { time, autoplay, message } = pending;
  pending = undefined;
  if (quality === 'original') {
    originalHeight = video.videoHeight;
    updateHistory(video.duration);
  }
  seek.max = video.duration;
  get('duration').textContent = formatTime(video.duration);
  if (time > 0) video.currentTime = Math.min(time, video.duration);
  video.playbackRate = rate;
  ready = true;
  controls.disabled = false;
  get('pip').disabled = !(document.pictureInPictureEnabled && video.requestPictureInPicture) &&
    !video.webkitSupportsPresentationMode?.('picture-in-picture');
  renderTime();
  renderBuffered();
  renderQuality();
  showControls();
  status.textContent = message || (time > 0 ? `Resumed at ${formatTime(video.currentTime)}.` : '');
  if (autoplay) startPlayback();
});

function handleSourceError() {
  if (!current || !preview.hidden) return;
  savePosition();
  ready = false;
  controls.disabled = true;
  const request = pending;
  pending = undefined;
  if (request?.fallback) {
    loadSource(request.fallback, request.time, request.autoplay, undefined, 'That quality could not play. Returned to the previous source.');
    return;
  }
  setMenu(false);
  status.textContent = apiKey
    ? 'Playback failed. Check the API key, Drive sharing, and video format.'
    : 'Drive could not stream this link without a key. Add a Google Drive API key in Settings to retry.';
  if (!apiKey && !settings.open) settings.showModal();
}

video.addEventListener('error', handleSourceError);
video.addEventListener('progress', renderBuffered);
for (const event of ['timeupdate', 'seeked', 'pause', 'ended']) {
  video.addEventListener(event, () => {
    if (!ready) return;
    renderTime();
    savePosition();
  });
}
for (const event of ['play', 'pause', 'ended']) {
  video.addEventListener(event, () => {
    setIcon(get('play'), video.paused ? 'play' : 'pause', video.paused ? 'Play' : 'Pause');
    showControls();
  });
}
video.addEventListener('volumechange', () => {
  setIcon(get('mute'), video.muted ? 'mute' : 'volume', video.muted ? 'Unmute' : 'Mute');
  volume.value = video.muted ? 0 : video.volume;
});

function setKey(value) {
  apiKey = value;
  keyInput.value = apiKey;
  const saved = write('api-key', apiKey || null);
  get('settings-status').textContent = saved
    ? (apiKey ? 'API key saved.' : 'API key removed.')
    : 'Browser storage is unavailable.';
  if (current && preview.hidden) {
    savePosition();
    settings.close();
    loadSource(quality, position(current.id), false, quality === 'original' ? undefined : 'original');
  }
}

keyInput.value = apiKey;
get('settings-form').onsubmit = event => {
  event.preventDefault();
  setKey(keyInput.value.trim());
};
get('remove-key').onclick = () => setKey('');
get('key-toggle').onclick = () => {
  keyInput.value = apiKey;
  get('settings-status').textContent = '';
  settings.showModal();
};
get('history-toggle').onclick = () => {
  savePosition();
  renderHistory();
  get('history').showModal();
};
get('help-toggle').onclick = () => get('help').showModal();
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
}

get('play').onclick = togglePlayback;
get('back').onclick = () => skip(-10);
get('ahead').onclick = () => skip(10);
get('mute').onclick = toggleMute;
volume.oninput = () => changeVolume(Number(volume.value));
get('fullscreen').onclick = toggleFullscreen;
get('theater').onclick = toggleTheater;
get('pip').onclick = togglePiP;
get('playback-settings').onclick = () => setMenu(menu.hidden);
get('speed-toggle').onclick = () => {
  const panel = get('speed-menu');
  toggleDisclosure(get('quality-toggle'), get('quality-menu'), false);
  toggleDisclosure(get('speed-toggle'), panel, panel.hidden);
};
for (const value of speeds) {
  const button = document.createElement('button');
  button.className = 'menu-row';
  button.type = 'button';
  button.textContent = `${value}×`;
  button.setAttribute('aria-pressed', String(value === rate));
  button.onclick = () => {
    rate = value;
    video.playbackRate = value;
    for (const option of get('speed-menu').children) option.setAttribute('aria-pressed', String(option === button));
    get('speed-label').textContent = button.textContent;
    flash('speed', button.textContent);
    setMenu(false);
    player.focus({ preventScroll: true });
  };
  get('speed-menu').append(button);
}
get('quality-toggle').onclick = () => {
  const panel = get('quality-menu');
  toggleDisclosure(get('speed-toggle'), get('speed-menu'), false);
  toggleDisclosure(get('quality-toggle'), panel, panel.hidden);
};
get('add-quality').onclick = () => {
  const form = get('quality-form');
  toggleDisclosure(get('add-quality'), form, form.hidden);
  if (!form.hidden) get('quality-url').focus();
};
get('quality-form').onsubmit = event => {
  event.preventDefault();
  const field = get('quality-url');
  const option = get('quality-resolution').value;
  try {
    const source = parseDriveLink(field.value);
    if (source.id === current.id) {
      get('quality-status').textContent = 'Use a separate Drive file for this quality.';
      return;
    }
    qualityLinks[option] = source.view;
    const saved = write(`quality:${current.id}`, JSON.stringify(qualityLinks));
    field.value = '';
    get('quality-status').textContent = saved ? 'Quality link saved.' : 'Quality link added for this session.';
    renderQuality();
  } catch {
    get('quality-status').textContent = 'Enter a valid Google Drive file link.';
  }
};
get('data-saver').onclick = enablePreview;
for (const mode of ['fit', 'fill']) {
  get(mode).onclick = () => {
    player.classList.toggle('fill', mode === 'fill');
    get('fit').setAttribute('aria-pressed', String(mode === 'fit'));
    get('fill').setAttribute('aria-pressed', String(mode === 'fill'));
  };
}

function seekPreview(event) {
  if (!ready) return;
  const box = seek.getBoundingClientRect();
  const offset = Math.min(box.width, Math.max(0, event.clientX - box.left));
  const tooltip = get('seek-preview');
  tooltip.textContent = formatTime(video.duration * offset / box.width);
  tooltip.hidden = false;
  const half = tooltip.offsetWidth / 2;
  tooltip.style.left = `${Math.min(box.width - half, Math.max(half, offset))}px`;
}
seek.oninput = () => seekTo(Number(seek.value));
seek.addEventListener('pointermove', seekPreview);
seek.addEventListener('pointerdown', event => {
  dragging = true;
  get('timeline').classList.add('dragging');
  seekPreview(event);
});
seek.addEventListener('pointerleave', () => {
  if (!dragging) get('seek-preview').hidden = true;
});
for (const event of ['pointerup', 'pointercancel']) {
  window.addEventListener(event, () => {
    if (!dragging) return;
    dragging = false;
    get('timeline').classList.remove('dragging');
    get('seek-preview').hidden = true;
    showControls();
  });
}

player.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') showControls();
});
controls.addEventListener('pointerleave', showControls);
controls.addEventListener('focusin', showControls);
controls.addEventListener('focusout', showControls);
video.addEventListener('pointerup', event => {
  if (!ready || event.button !== 0) return;
  if (!menu.hidden) {
    setMenu(false);
    return;
  }
  if (event.pointerType === 'mouse') {
    togglePlayback();
    return;
  }
  const bounds = video.getBoundingClientRect();
  const fraction = (event.clientX - bounds.left) / bounds.width;
  const side = fraction < 1 / 3 ? -1 : fraction > 2 / 3 ? 1 : 0;
  const now = performance.now();
  if (side && lastTap?.side === side && now - lastTap.at < 330) {
    lastTap = undefined;
    skip(side * 10);
    const ripple = get('ripple');
    ripple.style.left = side < 0 ? '17%' : '83%';
    rippleAnimation?.cancel();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      rippleAnimation = ripple.animate([
        { backgroundColor: '#ffffff33', transform: 'translate(-50%, -50%) scale(.65)' },
        { backgroundColor: '#ffffff00', transform: 'translate(-50%, -50%) scale(1.5)' },
      ], 380);
    }
    return;
  }
  lastTap = { side, at: now };
  if (video.paused || player.classList.contains('controls-hidden')) showControls();
  else player.classList.add('controls-hidden');
});

document.addEventListener('pointerdown', event => {
  keyboardNavigation = false;
  if (!menu.hidden && !event.target.closest('#playback-menu, #playback-settings')) setMenu(false);
});
window.addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePosition();
});
document.addEventListener('fullscreenchange', updateFullscreen);

document.addEventListener('keydown', event => {
  if (event.key === 'Tab') keyboardNavigation = true;
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') {
    if (!menu.hidden) {
      setMenu(false);
      get('playback-settings').focus();
    } else if (player.classList.contains('expanded')) {
      player.classList.remove('expanded');
      updateFullscreen();
    }
  }
  if (event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest('input, select, textarea, [contenteditable]')) return;
  if (event.key === ' ' && event.target.closest('button, a, summary')) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === '?') {
    event.preventDefault();
    if (!event.repeat) get('help').showModal();
    return;
  }
  if (!ready) return;
  const actions = {
    ' ': togglePlayback,
    k: togglePlayback,
    ArrowLeft: () => skip(-10),
    ArrowRight: () => skip(10),
    ArrowUp: () => changeVolume(video.volume + 0.05),
    ArrowDown: () => changeVolume(video.volume - 0.05),
    m: toggleMute,
    f: toggleFullscreen,
    t: toggleTheater,
  };
  if (!Object.hasOwn(actions, key)) return;
  event.preventDefault();
  if (!event.repeat || key.startsWith('Arrow')) actions[key]();
});

const lastVideo = read('last-video');
if (lastVideo) {
  input.value = lastVideo;
  loadVideo(lastVideo);
}
