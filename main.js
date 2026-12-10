import * as THREE from './vendor/three.module.js';
import { createCameraFeeds } from './camera-feeds.js';
const SETTINGS = {
  count: 150,
  radius: 5,
  idleSpeed: 0.035,
  dragSpeed: 0.005,
  zoomSpeed: 0.009,
  insideTravel: 0.65,
  pullbackLimit: 2.2,
};

const world = document.querySelector('#world');
const preview = document.querySelector('#preview');
const previewImage = document.querySelector('#preview-image');
const previewTitle = document.querySelector('#preview-title');
const previewTime = document.querySelector('#preview-time');
const previewLocalTime = document.querySelector('#preview-local-time');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

try {
  await start();
} catch (error) {
  document.querySelector('#error').hidden = false;
  console.error(error);
}

async function start() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.03, 100);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.setClearColor(0x000000);
  world.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    document.querySelector('#error').hidden = false;
  });

  const sphere = new THREE.Group();
  scene.add(sphere);
  const fragments = [];
  let selected = null;
  const feeds = await createCameraFeeds(feed => {
    if (selected?.userData.feed === feed) updatePreview(feed);
  });
  const panelFeeds = feeds;
  let seed = 42;
  function random() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < SETTINGS.count; i++) {
    const y = 1 - 2 * (i + 0.5) / SETTINGS.count;
    const ringRadius = Math.sqrt(1 - y * y);
    const angle = goldenAngle * i;
    const width = 0.68 + random() * 0.46;
    const height = width / (1.15 + random() * 0.7);
    const feedIndex = i % panelFeeds.length;
    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({
      map: panelFeeds[feedIndex].texture, side: THREE.DoubleSide,
      color: 0xbcbcbc,
    });
    const fragment = new THREE.Mesh(geometry, material);
    fragment.position.set(
      Math.cos(angle) * ringRadius, y, Math.sin(angle) * ringRadius,
    ).multiplyScalar(SETTINGS.radius);
    fragment.lookAt(fragment.position.clone().multiplyScalar(2));
    fragment.rotateZ((random() - 0.5) * 0.16);
    fragment.userData.feed = panelFeeds[feedIndex];
    sphere.add(fragment);
    fragments.push(fragment);
  }
  function initialDistance() {
    const limitingFov = Math.min(camera.fov * Math.PI / 180,
      2 * Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect));
    return SETTINGS.radius / Math.sin(limitingFov / 2) * 1.18;
  }
  let targetDistance = initialDistance();
  camera.position.z = targetDistance;
  let targetX = 0.15;
  let targetY = 0;
  let lastInteraction = 0;
  let keyboardIndex = -1;
  let keyboardMode = false;
  const pointer = new THREE.Vector2(3, 3);
  const raycaster = new THREE.Raycaster();

  function select(fragment) {
    if (fragment === selected) return;
    if (selected) selected.material.color.setHex(0xbcbcbc);
    selected = fragment;
    preview.hidden = !fragment;
    if (!fragment) return;
    fragment.material.color.setHex(0xffffff);
    updatePreview(fragment.userData.feed);
  }

  function updatePreview(feed) {
    previewImage.hidden = !feed.image;
    if (feed.image) previewImage.src = feed.image;
    previewImage.alt = `Camera snapshot: ${feed.name}, ${feed.city}`;
    previewTitle.textContent = `${feed.name} / ${feed.city}, ${feed.country}`;
    previewTime.textContent = feed.retrievedAt
      ? `FETCHED ${new Date(feed.retrievedAt).toLocaleTimeString()}${feed.status === 'stale' ? ' · LAST RECEIVED' : ''}`
      : 'FETCHED —';
    updateLocalTime(feed);
  }

  function updateLocalTime(feed) {
    previewLocalTime.textContent = `LOCAL ${new Date().toLocaleTimeString([], {
      timeZone: feed.timeZone, timeZoneName: 'short',
    })}`;
  }

  function dismissPreview() {
    pointer.set(3, 3);
    select(null);
  }
  world.addEventListener('blur', dismissPreview);

  function updatePointer(event) {
    pointer.set(event.clientX / innerWidth * 2 - 1, -(event.clientY / innerHeight) * 2 + 1);
  }
  function pick() {
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    select(raycaster.intersectObjects(fragments, false)[0]?.object ?? null);
  }
  const pointers = new Map();
  let dragged = false;
  let pinchDistance = 0;
  function fingerDistance() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    world.focus({ preventScroll: true });
    keyboardMode = false;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
    dragged = false;
    select(null);
    canvas.classList.add('dragging');
    lastInteraction = performance.now();
    if (pointers.size === 2) pinchDistance = fingerDistance();
  });
  canvas.addEventListener('pointermove', event => {
    updatePointer(event);
    keyboardMode = false;
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) dragged = true;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const distance = fingerDistance();
      targetDistance -= (distance - pinchDistance) * 0.035;
      pinchDistance = distance;
    } else {
      targetY += dx * SETTINGS.dragSpeed;
      targetX += dy * SETTINGS.dragSpeed;
    }
    clampDistance();
    lastInteraction = performance.now();
  });
  function endPointer(event) {
    pointers.delete(event.pointerId);
    if (pointers.size === 0) canvas.classList.remove('dragging');
    lastInteraction = performance.now();
    if (event.type === 'pointerup' && event.pointerType !== 'touch' && !dragged) {
      updatePointer(event);
      pick();
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('lostpointercapture', () => {
    if (!pointers.size) canvas.classList.remove('dragging');
  });
  canvas.addEventListener('pointerleave', event => {
    pointer.set(3, 3);
    if (!pointers.size) select(null);
  });
  function clampDistance() {
    const nearest = -SETTINGS.radius * SETTINGS.insideTravel;
    const farthest = initialDistance() * SETTINGS.pullbackLimit;
    targetDistance = THREE.MathUtils.clamp(targetDistance, nearest, farthest);
  }
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    dismissPreview();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    targetDistance -= event.deltaY * unit * SETTINGS.zoomSpeed;
    clampDistance();
    select(null);
    lastInteraction = performance.now();
  }, { passive: false });
  world.addEventListener('keydown', event => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', 'Home', 'Escape', 'Tab'];
    if (!keys.includes(event.key)) return;
    if (event.key === 'Tab' && ((event.shiftKey && keyboardIndex <= 0) ||
        (!event.shiftKey && keyboardIndex === fragments.length - 1))) {
      select(null);
      keyboardIndex = -1;
      return;
    }
    event.preventDefault();
    keyboardMode = true;
    lastInteraction = performance.now();
    if (event.key === 'Tab') {
      keyboardIndex += event.shiftKey ? -1 : 1;
      select(fragments[keyboardIndex]);
      return;
    }
    select(null);
    if (event.key === 'ArrowLeft') targetY -= 0.12;
    if (event.key === 'ArrowRight') targetY += 0.12;
    if (event.key === 'ArrowUp') targetX -= 0.12;
    if (event.key === 'ArrowDown') targetX += 0.12;
    if (event.key === '+' || event.key === '=') targetDistance -= 0.8;
    if (event.key === '-') targetDistance += 0.8;
    if (event.key === 'Home') {
      targetDistance = initialDistance();
      targetX = 0.15;
      targetY = 0;
    }
    if (event.key === 'Escape') pointer.set(3, 3);
    clampDistance();
  });

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    clampDistance();
  });
  let previousTime = performance.now();
  let previousSecond = 0;
  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min((now - previousTime) / 1000, 0.05);
    previousTime = now;
    if (!pointers.size && !reducedMotion.matches) {
      targetY += SETTINGS.idleSpeed * dt;
    }
    const smoothing = reducedMotion.matches ? 1 : 1 - Math.exp(-9 * dt);
    sphere.rotation.x += (targetX - sphere.rotation.x) * smoothing;
    sphere.rotation.y += (targetY - sphere.rotation.y) * smoothing;
    camera.position.z += (targetDistance - camera.position.z) * smoothing;
    if (!pointers.size && !keyboardMode && now - lastInteraction > 250) pick();
    const second = Math.floor(Date.now() / 1000);
    if (selected && second !== previousSecond) updateLocalTime(selected.userData.feed);
    previousSecond = second;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);
}
