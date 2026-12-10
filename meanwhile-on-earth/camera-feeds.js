import * as THREE from './vendor/three.module.js';
import { CAMERA_API_BASE } from './config.js';
export async function createCameraFeeds(onChange) {
  const response = await fetch('./cameras.json');
  if (!response.ok) throw new Error('Could not read cameras.json');
  const cameras = await response.json();
  if (!cameras.length) throw new Error('Add at least one camera to cameras.json');

  const feeds = cameras.map(camera => {
    const placeholder = document.createElement('canvas');
    placeholder.width = 320;
    placeholder.height = 200;
    const context = placeholder.getContext('2d');
    context.fillStyle = '#121719';
    context.fillRect(0, 0, 320, 200);
    const texture = new THREE.CanvasTexture(placeholder);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { ...camera, texture, image: '', retrievedAt: null,
      status: 'connecting', busy: false, nextRefresh: 0 };
  });

  async function refresh(feed) {
    feed.busy = true;
    let nextImageUrl;
    try {
      const url = new URL('frame', new URL(CAMERA_API_BASE, document.baseURI));
      url.searchParams.set('id', feed.id);
      const response = await fetch(url, {
        cache: 'no-store', signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error(`Camera request failed: ${response.status}`);
      const blob = await response.blob();
      nextImageUrl = URL.createObjectURL(blob);
      const image = new Image();
      image.src = nextImageUrl;
      await image.decode();
      const previousUrl = feed.image;
      const surface = feed.texture.image;
      const context = surface.getContext('2d');
      context.fillStyle = '#000';
      context.fillRect(0, 0, surface.width, surface.height);
      const scale = Math.min(surface.width / image.width, surface.height / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.drawImage(image, (surface.width - width) / 2, (surface.height - height) / 2, width, height);
      feed.texture.needsUpdate = true;
      feed.image = nextImageUrl;
      feed.retrievedAt = response.headers.get('X-Retrieved-At');
      feed.status = 'ready';
      onChange(feed);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
    } catch (error) {
      if (nextImageUrl) URL.revokeObjectURL(nextImageUrl);
      feed.status = feed.image ? 'stale' : 'unavailable';
      onChange(feed);
    } finally {
      feed.busy = false;
      feed.nextRefresh = Date.now() + (feed.status === 'ready' ? feed.refreshSeconds : 60) * 1000;
    }
  }

  function schedule() {
    if (document.hidden) return;
    const capacity = 4 - feeds.filter(feed => feed.busy).length;
    const due = feeds.filter(feed => !feed.busy && feed.nextRefresh <= Date.now())
      .sort((a, b) => a.nextRefresh - b.nextRefresh);
    due.slice(0, capacity).forEach(feed => refresh(feed));
  }
  let timer = setInterval(schedule, 100);
  addEventListener('pageshow', event => {
    if (event.persisted) { timer = setInterval(schedule, 100); schedule(); }
  });
  document.addEventListener('visibilitychange', schedule);
  addEventListener('pagehide', () => clearInterval(timer), { once: true });
  schedule();
  return feeds;
}
