import { driveMediaUrl, parseDriveLink } from './drive.mjs';

const get = id => document.getElementById(id);
const video = get('video');
const player = get('player');
const stage = get('stage');
const controls = get('controls');
const seek = get('seek');
const volume = get('volume');
const status = get('status');
const input = get('drive-url');
const title = get('video-title');
const addDialog = get('add-dialog');
const spinner = get('buffer-spinner');
const slowPrompt = get('slow-prompt');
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
let statusTimer;
let lastPositionSave = -Infinity;
let metadataRequest;
let queue = readJSON('queue', []);
let waitingForBuffer = false;
let bufferTimer;
let stalls = [];
let promptDismissed = false;
let previewWasPlaying = false;
let rotated = false;
let nativeOrientation = false;
let rotationPending = false;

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

function savePosition(force = true) {
  if (!ready || !Number.isFinite(video.currentTime)) return;
  const now = performance.now();
  if (!force && now - lastPositionSave < 5000) return;
  lastPositionSave = now;
  write(`position:${current.id}`, video.currentTime);
}

function showStatus(message) {
  clearTimeout(statusTimer);
  status.textContent = message;
  status.classList.toggle('visible', Boolean(message));
  if (message) statusTimer = setTimeout(() => status.classList.remove('visible'), 2000);
}

function displayTitle(value) {
  title.textContent = value;
  title.title = value;
}

async function loadTitle(file) {
  metadataRequest?.abort();
  metadataRequest = undefined;
  if (!apiKey) return;
  const request = new AbortController();
  metadataRequest = request;
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${file.id}`);
  url.search = new URLSearchParams({ fields: 'name', key: apiKey });
  try {
    const headers = file.resourceKey ? { 'X-Goog-Drive-Resource-Keys': `${file.id}/${file.resourceKey}` } : {};
    const response = await fetch(url, { signal: request.signal, headers });
    if (!response.ok) return;
    const { name } = await response.json();
    if (!name || request.signal.aborted || current !== file) return;
    displayTitle(name);
    updateHistory(undefined, name);
  } catch {
    // Metadata is optional and never gates media playback.
  }
}

function updateHistory(duration, name) {
  const history = readJSON('history', []);
  const entry = history.find(item => item.id === current.id);
  write('history', JSON.stringify([
    { id: current.id, url: current.view, name: name ?? entry?.name, duration: duration ?? entry?.duration ?? 0 },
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
  for (const { id, url, duration, name } of history) {
    const item = document.createElement('button');
    const title = document.createElement('span');
    const clock = document.createElement('small');
    const progress = document.createElement('progress');
    const saved = ready && id === current.id ? video.currentTime : position(id);
    item.className = 'history-item';
    item.type = 'button';
    title.textContent = name || url.replace(/^https:\/\//, '');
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

function renderQueue() {
  const list = get('queue-list');
  list.replaceChildren();
  get('queue-section').hidden = !queue.length;
  const names = new Map(readJSON('history', []).map(item => [item.id, item.name]));
  for (const { id, url } of queue) {
    const row = document.createElement('li');
    const line = document.createElement('div');
    const play = document.createElement('button');
    const remove = get('add-dialog').querySelector('[data-close]').cloneNode(true);
    remove.removeAttribute('data-close');
    remove.setAttribute('aria-label', 'Remove from queue');
    play.className = 'history-item';
    play.type = 'button';
    const label = document.createElement('span');
    label.textContent = names.get(id) || `Drive video · ${id.slice(-8)}`;
    play.title = url;
    play.append(label);
    play.onclick = () => playQueued(id);
    remove.onclick = () => setQueue(queue.filter(item => item.id !== id));
    line.append(play, remove);
    row.append(line);
    list.append(row);
  }
}

function setQueue(items) {
  queue = items;
  const saved = write('queue', JSON.stringify(queue));
  renderQueue();
  return saved;
}

function playQueued(id) {
  const item = queue.find(entry => entry.id === id);
  if (!item || !loadVideo(item.url, true)) return;
  setQueue(queue.filter(entry => entry.id !== id));
  addDialog.close();
  player.focus({ preventScroll: true });
}

get('add-link').onclick = () => {
  get('queue-status').textContent = '';
  renderQueue();
  addDialog.showModal();
};

get('queue-form').onsubmit = event => {
  event.preventDefault();
  const field = get('queue-links');
  const lines = field.value.trim().split(/\s+/);
  let files;
  try {
    files = lines.map(parseDriveLink);
  } catch {
    get('queue-status').textContent = 'Use valid Google Drive file links, one per line.';
    return;
  }
  const playNow = event.submitter?.value === 'play';
  const first = playNow ? files.shift() : null;
  const items = new Map(queue.map(item => [item.id, item]));
  for (const file of files) items.set(file.id, { id: file.id, url: file.view });
  if (first) items.delete(first.id);
  const saved = setQueue([...items.values()]);
  field.value = '';
  get('queue-status').textContent = saved ? 'Queue saved.' : 'Queue available for this session.';
  if (first && loadVideo(first.view, true)) {
    addDialog.close();
    player.focus({ preventScroll: true });
  }
};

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
  if (!ready || video.paused || waitingForBuffer) return;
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
  get('timeline').style.setProperty('--played', `${Math.min(100, video.currentTime / video.duration * 100)}%`);
}

function renderBuffered() {
  const track = get('buffered');
  if (!ready) {
    track.replaceChildren();
    return;
  }
  const { buffered, duration } = video;
  for (let index = 0; index < buffered.length; index++) {
    let segment = track.children[index];
    if (!segment) {
      segment = document.createElement('span');
      track.append(segment);
    }
    const start = buffered.start(index);
    const end = buffered.end(index);
    segment.style.left = `${start / duration * 100}%`;
    segment.style.width = `${(end - start) / duration * 100}%`;
  }
  while (track.children.length > buffered.length) track.lastElementChild.remove();
}

function seekTo(time) {
  if (!ready) return;
  video.currentTime = Math.min(video.duration, Math.max(0, time));
  renderTime();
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
    if (error.name === 'NotAllowedError') showStatus('Press Play to continue.');
    else if (error.name !== 'AbortError') showStatus('Playback could not start. Try Play again.');
  }
}

function syncPlayButton() {
  const paused = video.paused && !waitingForBuffer;
  setIcon(get('play'), paused ? 'play' : 'pause', paused ? 'Play' : 'Pause');
}

function stopRecovery() {
  waitingForBuffer = false;
  clearInterval(bufferTimer);
  spinner.hidden = true;
  syncPlayButton();
}

function resetStalls() {
  stopRecovery();
  stalls = [];
  promptDismissed = false;
  slowPrompt.hidden = true;
}

function checkBuffer() {
  if (!waitingForBuffer || video.seeking) return;
  const time = video.currentTime;
  const target = Math.min(3.5, video.duration - time);
  for (let index = 0; index < video.buffered.length; index++) {
    if (video.buffered.start(index) <= time + 0.05 &&
        video.buffered.end(index) - time >= target - 0.05) {
      stopRecovery();
      startPlayback();
      return;
    }
  }
}

video.addEventListener('waiting', () => {
  if (video.paused || !preview.hidden) return;
  spinner.hidden = false;
  if (!ready || video.seeking || waitingForBuffer) return;
  const now = performance.now();
  stalls = stalls.filter(time => now - time <= 20000);
  stalls.push(now);
  if (stalls.length > 2 && !promptDismissed) slowPrompt.hidden = false;
  waitingForBuffer = true;
  video.pause();
  syncPlayButton();
  showControls();
  bufferTimer = setInterval(checkBuffer, 250);
});

for (const event of ['progress', 'canplay', 'seeked']) video.addEventListener(event, checkBuffer);
video.addEventListener('playing', () => { spinner.hidden = true; });
get('slow-dismiss').onclick = () => {
  promptDismissed = true;
  slowPrompt.hidden = true;
};
get('slow-enable').onclick = () => enablePreview();

function togglePlayback() {
  if (!ready) return;
  if (waitingForBuffer) {
    stopRecovery();
    savePosition();
    return;
  }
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

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement;
}

function isFullscreen() {
  return fullscreenElement() === stage || stage.classList.contains('expanded');
}

function resizeFullscreen() {
  if (!isFullscreen()) return;
  const viewport = window.visualViewport;
  const width = Math.min(window.innerWidth, viewport?.width || window.innerWidth);
  const height = Math.min(window.innerHeight, viewport?.height || window.innerHeight);
  stage.style.setProperty('--visible-width', `${width}px`);
  stage.style.setProperty('--visible-height', `${height}px`);
  stage.classList.toggle('rotated', rotated && !rotationPending && window.innerHeight > window.innerWidth);
}

function updateFullscreen() {
  if (fullscreenElement() === stage) stage.classList.remove('expanded');
  const active = isFullscreen();
  if (active) resizeFullscreen();
  else clearRotation();
  setIcon(get('fullscreen'), active ? 'exitfull' : 'full', active ? 'Exit fullscreen' : 'Fullscreen');
  showControls();
}

function clearRotation() {
  rotated = false;
  if (nativeOrientation) screen.orientation?.unlock?.();
  nativeOrientation = false;
  stage.classList.remove('rotated');
  get('rotate').setAttribute('aria-pressed', 'false');
}

async function enterFullscreen() {
  if (isFullscreen()) return;
  const request = stage.requestFullscreen || stage.webkitRequestFullscreen;
  if (request) {
    try {
      const result = request.call(stage);
      if (result) await result;
      else if (!isFullscreen()) {
        await new Promise(resolve => {
          const timer = setTimeout(done, 400);
          document.addEventListener('webkitfullscreenchange', done, { once: true });
          function done() {
            clearTimeout(timer);
            document.removeEventListener('webkitfullscreenchange', done);
            resolve();
          }
        });
      }
      if (isFullscreen()) {
        updateFullscreen();
        return;
      }
    } catch {
      // Expand the stage when element fullscreen is unavailable.
    }
  }
  stage.classList.add('expanded');
  updateFullscreen();
}

async function toggleFullscreen() {
  if (!isFullscreen()) {
    await enterFullscreen();
    return;
  }
  clearRotation();
  if (fullscreenElement() === stage) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    await exit.call(document);
  } else stage.classList.remove('expanded');
  updateFullscreen();
}

async function toggleRotation() {
  showControls();
  if (rotationPending) return;
  if (rotated) {
    clearRotation();
    resizeFullscreen();
    return;
  }
  rotationPending = true;
  try {
    await enterFullscreen();
    if (!isFullscreen()) return;
    rotated = true;
    get('rotate').setAttribute('aria-pressed', 'true');
    try {
      await screen.orientation.lock('landscape');
      if (rotated && isFullscreen()) nativeOrientation = true;
      else screen.orientation?.unlock?.();
    } catch {
      // The viewport dimensions determine whether CSS rotation is needed.
    }
  } finally {
    rotationPending = false;
    resizeFullscreen();
    showControls();
  }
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
  resetStalls();
  pending = { time, autoplay, fallback, message };
  quality = option;
  ready = false;
  controls.disabled = true;
  video.pause();
  video.hidden = false;
  get('empty').hidden = true;
  showStatus('Loading video…');
  renderQuality();
  renderBuffered();
  video.src = driveMediaUrl(source, apiKey);
}

function loadVideo(value, autoplay = false) {
  let next;
  try {
    next = parseDriveLink(value);
  } catch {
    showStatus('Enter a link to a Google Drive video file.');
    return false;
  }
  const sameFile = current?.view === next.view;
  if (sameFile && ready) {
    if (!preview.hidden) resumeNative();
    else if (autoplay && video.paused && !waitingForBuffer) startPlayback();
    return true;
  }
  savePosition();
  leavePreview();
  setMenu(false);
  current = next;
  lastPositionSave = -Infinity;
  originalHeight = 0;
  get('quality-form').reset();
  qualityLinks = readJSON(`quality:${current.id}`, {});
  write('last-video', next.view);
  updateHistory();
  const knownName = readJSON('history', []).find(item => item.id === next.id)?.name;
  displayTitle(knownName || 'Drive video');
  loadTitle(next);
  loadSource('original', position(current.id), autoplay);
  return true;
}

function switchQuality(option) {
  if (!ready) return;
  const time = video.currentTime;
  const autoplay = waitingForBuffer || !video.paused;
  const fallback = quality;
  savePosition();
  loadSource(option, time, autoplay, fallback);
}

function enablePreview() {
  if (!ready || !preview.hidden) return;
  savePosition();
  previewWasPlaying = waitingForBuffer || !video.paused;
  stopRecovery();
  slowPrompt.hidden = true;
  setMenu(false);
  video.pause();
  controls.disabled = true;
  video.hidden = true;
  const url = new URL(current.view);
  url.pathname = url.pathname.replace(/\/view$/, '/preview');
  preview.src = url.href;
  preview.hidden = false;
  get('preview-bar').hidden = false;
  get('data-saver').setAttribute('aria-checked', 'true');
  showStatus('');
  get('return-native').focus();
}

function resumeNative() {
  leavePreview();
  resetStalls();
  video.hidden = false;
  controls.disabled = !ready;
  showControls();
  if (!ready || video.error) {
    loadSource(quality, position(current.id), previewWasPlaying, quality === 'original' ? undefined : 'original');
    return;
  }
  showStatus(`Resumed at ${formatTime(video.currentTime)}`);
  if (previewWasPlaying) startPlayback();
}

get('return-native').onclick = () => {
  resumeNative();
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
  get('load-form').hidden = true;
  get('add-link').hidden = false;
  title.hidden = false;
  get('pip').disabled = !(document.pictureInPictureEnabled && video.requestPictureInPicture) &&
    !video.webkitSupportsPresentationMode?.('picture-in-picture');
  renderTime();
  renderBuffered();
  renderQuality();
  showControls();
  showStatus(message || (time > 0 ? `Resumed at ${formatTime(video.currentTime)}` : ''));
  if (autoplay) startPlayback();
});

function handleSourceError() {
  if (!current || !preview.hidden) return;
  stopRecovery();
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
  showStatus(apiKey
    ? 'Playback failed. Check the API key, Drive sharing, and video format.'
    : 'Add a Google Drive API key in Settings to retry.');
  if (!apiKey && !settings.open) settings.showModal();
}

video.addEventListener('error', handleSourceError);
for (const event of ['progress', 'timeupdate', 'canplay', 'seeked']) {
  video.addEventListener(event, renderBuffered);
}
for (const event of ['timeupdate', 'seeked', 'pause', 'ended']) {
  video.addEventListener(event, () => {
    if (!ready) return;
    renderTime();
    if (event !== 'seeked') savePosition(event !== 'timeupdate');
  });
}
video.addEventListener('ended', () => {
  const next = queue.find(item => item.id !== current?.id);
  if (next) playQueued(next.id);
});
for (const event of ['play', 'pause', 'ended']) {
  video.addEventListener(event, () => {
    if (video.paused && !waitingForBuffer) spinner.hidden = true;
    syncPlayButton();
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
  if (!current) return;
  settings.close();
  loadTitle(current);
  if (!ready && preview.hidden) {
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
get('rotate').onclick = toggleRotation;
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

function seekFraction(event) {
  const box = seek.getBoundingClientRect();
  const rotatedStage = stage.classList.contains('rotated');
  const offset = rotatedStage ? event.clientY - box.top : event.clientX - box.left;
  const length = rotatedStage ? box.height : box.width;
  return length ? Math.min(1, Math.max(0, offset / length)) : 0;
}

function seekPreview(event, scrub = false) {
  if (!ready) return;
  const fraction = seekFraction(event);
  const time = video.duration * fraction;
  const tooltip = get('seek-preview');
  tooltip.textContent = formatTime(time);
  tooltip.hidden = false;
  const width = seek.clientWidth;
  const half = tooltip.offsetWidth / 2;
  tooltip.style.left = `${Math.min(width - half, Math.max(half, fraction * width))}px`;
  if (scrub) seekTo(time);
}

seek.oninput = () => seekTo(Number(seek.value));
seek.addEventListener('pointermove', event => seekPreview(event, seek.hasPointerCapture(event.pointerId)));
seek.addEventListener('pointerdown', event => {
  if (!ready || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  seek.focus({ preventScroll: true });
  seek.setPointerCapture(event.pointerId);
  dragging = true;
  get('timeline').classList.add('dragging');
  seekPreview(event, true);
});
seek.addEventListener('pointerleave', () => {
  if (!dragging) get('seek-preview').hidden = true;
});
seek.addEventListener('pointerup', event => {
  if (seek.hasPointerCapture(event.pointerId)) seekPreview(event, true);
});
seek.addEventListener('lostpointercapture', () => {
  dragging = false;
  get('timeline').classList.remove('dragging');
  get('seek-preview').hidden = true;
  showControls();
});

player.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') showControls();
});
controls.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') showControls();
});
controls.addEventListener('focusin', showControls);
controls.addEventListener('focusout', () => {
  if (keyboardNavigation) showControls();
});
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
  const fraction = stage.classList.contains('rotated')
    ? (event.clientY - bounds.top) / bounds.height
    : (event.clientX - bounds.left) / bounds.width;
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
  const keepPausedControls = video.paused && !rotated;
  if (keepPausedControls || player.classList.contains('controls-hidden')) showControls();
  else {
    clearTimeout(hideTimer);
    player.classList.add('controls-hidden');
  }
});

document.addEventListener('pointerdown', event => {
  keyboardNavigation = false;
  if (!menu.hidden && !event.target.closest('#playback-menu, #playback-settings')) setMenu(false);
});
window.addEventListener('pagehide', () => savePosition());
window.addEventListener('beforeunload', () => savePosition());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePosition();
});
document.addEventListener('fullscreenchange', updateFullscreen);
document.addEventListener('webkitfullscreenchange', updateFullscreen);
window.addEventListener('resize', resizeFullscreen);
window.visualViewport?.addEventListener('resize', resizeFullscreen);
screen.orientation?.addEventListener?.('change', resizeFullscreen);

document.addEventListener('keydown', event => {
  if (event.key === 'Tab') keyboardNavigation = true;
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') {
    if (!menu.hidden) {
      setMenu(false);
      get('playback-settings').focus();
    } else if (stage.classList.contains('expanded')) {
      stage.classList.remove('expanded');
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
