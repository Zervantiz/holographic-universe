import "./style.css";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera.js";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight.js";
import { Engine } from "@babylonjs/core/Engines/engine.js";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight.js";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { Scene } from "@babylonjs/core/scene.js";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator.js";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh.js";
import { DominionSimulation, PLANET_RADIUS, type PhysicsEntity } from "./simulation";
import type { DominionEntityState, DominionWorldState } from "./shared";

type CameraMode = "CHASE" | "COCKPIT" | "FREE";
type Scenario = "empty" | "planet" | "ship" | "station" | "debris10" | "debris50" | "debris100";
type ComponentType = "strut" | "panel" | "hub";

interface BenchResult {
  scenario: Scenario;
  renderer: string;
  viewport: string;
  samples: number;
  averageFps: number;
  minimumFps: number;
  p95FrameMs: number;
  averagePhysicsMs: number;
  maxPhysicsMs: number;
  activeBodies: number;
  activeMeshes: number;
  averageDrawCalls: number;
  maxDrawCalls: number;
  heapMb: number | null;
  visibility: DocumentVisibilityState;
}

interface DominionWindow extends Window {
  dominionDebug?: {
    snapshot: () => DominionWorldState;
    select: (id: string) => void;
    fireAt: (id: string) => string;
    build: (kind: ComponentType) => string;
    remove: (id: string) => void;
    damage: (id: string, value: number) => void;
    break: (jointId: string) => boolean;
    pause: (value: boolean) => void;
    reset: () => void;
    stage: (value: Scenario) => void;
  };
  dominionWorldState?: DominionWorldState;
}

const $ = <T extends HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing DOM element: ${selector}`);
  return found;
};
const id = <T extends HTMLElement>(name: string) => $<T>(`#${name}`);
const canvas = id<HTMLCanvasElement>("renderCanvas");

let engine: Engine | import("@babylonjs/core/Engines/webgpuEngine.js").WebGPUEngine | null = null;
let rendererName: "WEBGPU" | "WEBGL2" = "WEBGL2";
let webGpuFallbackReason = "";
const gpuApi = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
if (gpuApi) {
  try {
    const adapter = await gpuApi.requestAdapter();
    if (adapter) {
      const { WebGPUEngine } = await import("@babylonjs/core/Engines/webgpuEngine.js");
      const gpu = new WebGPUEngine(canvas, {
        antialias: !matchMedia("(pointer: coarse)").matches,
        adaptToDeviceRatio: true,
        powerPreference: "high-performance"
      });
      await gpu.initAsync();
      engine = gpu;
      rendererName = "WEBGPU";
    }
  } catch (error) {
    webGpuFallbackReason = error instanceof Error ? error.message : "WebGPU initialization failed";
  }
}
if (!engine) {
  engine = createWebGL();
  rendererName = "WEBGL2";
  if (gpuApi && !webGpuFallbackReason) webGpuFallbackReason = "No WebGPU adapter available";
}
const activeEngine = engine;
if (!activeEngine) throw new Error("Unable to initialize a supported renderer");

function createWebGL() {
  const mobile = matchMedia("(pointer: coarse)").matches || innerWidth <= 800;
  const result = new Engine(canvas, true, {
    antialias: !mobile,
    adaptToDeviceRatio: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance"
  }, true);
  result.setHardwareScalingLevel(mobile ? Math.max(1, devicePixelRatio) : Math.max(1, devicePixelRatio / 1.25));
  return result;
}

const simulation = await DominionSimulation.create();
simulation.configureDebris(10);

const scene = new Scene(activeEngine);
let benchmarkDrawCalls: number[] = [];
const drawCallCounter = activeEngine as Engine & {
  _drawCalls?: { current: number; fetchNewFrame: () => void };
};
scene.onBeforeAnimationsObservable.add(() => drawCallCounter._drawCalls?.fetchNewFrame());
scene.onAfterRenderObservable.add(() => {
  if (benchmark) benchmarkDrawCalls.push(drawCallCounter._drawCalls?.current ?? 0);
});
scene.clearColor = new Color4(0.002, 0.006, 0.013, 1);
scene.ambientColor = new Color3(0.08, 0.12, 0.17);
scene.skipPointerMovePicking = true;

const camera = new ArcRotateCamera("flight-camera", 0.4, 1.1, 23, Vector3.Zero(), scene);
camera.lowerRadiusLimit = 7;
camera.upperRadiusLimit = 900;
camera.minZ = 0.2;
camera.maxZ = 30000;
camera.wheelPrecision = 3;
camera.pinchPrecision = 14;
camera.inputs.clear();
scene.activeCamera = camera;

const sun = new DirectionalLight("system-primary", new Vector3(-0.56, -0.3, -0.77), scene);
sun.position.set(260, 145, 300);
sun.intensity = 2.8;
const fill = new HemisphericLight("system-fill", new Vector3(0, 1, 0), scene);
fill.intensity = 0.24;
fill.groundColor = new Color3(0.012, 0.035, 0.06);

const planetMaterial = new PBRMaterial("planet-surface", scene);
planetMaterial.albedoColor = new Color3(0.08, 0.29, 0.43);
planetMaterial.roughness = 0.82;
planetMaterial.metallic = 0.04;
planetMaterial.emissiveColor = new Color3(0.01, 0.035, 0.052);
planetMaterial.albedoTexture = createPlanetMap();
const planet = MeshBuilder.CreateSphere("elysium", { diameter: PLANET_RADIUS * 2, segments: 40 }, scene);
planet.material = planetMaterial;
planet.receiveShadows = true;
planet.metadata = { entityId: simulation.planet.id, kind: "planet", name: simulation.planet.name };

function createPlanetMap() {
  const texture = new DynamicTexture("elysium-cartography", { width: 512, height: 256 }, scene, false);
  const ctx = texture.getContext();
  const ocean = ctx.createLinearGradient(0, 0, 0, 256);
  ocean.addColorStop(0, "#1c475e");
  ocean.addColorStop(0.47, "#05718c");
  ocean.addColorStop(0.52, "#076d82");
  ocean.addColorStop(1, "#113447");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, 512, 256);
  let state = 0x5eed1234;
  const rand = () => {
    state = Math.imul(state ^ state >>> 15, 1 | state);
    state ^= state + Math.imul(state ^ state >>> 7, 61 | state);
    return ((state ^ state >>> 14) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 24; i += 1) {
    const x = rand() * 512, y = 28 + rand() * 200, rx = 10 + rand() * 45, ry = 5 + rand() * 22;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((rand() - 0.5) * 1.4);
    const land = ctx.createRadialGradient(0, 0, 1, 0, 0, rx);
    land.addColorStop(0, "#8ca27b");
    land.addColorStop(0.75, "#4e8174");
    land.addColorStop(1, "rgba(54, 117, 124, 0)");
    ctx.fillStyle = land;
    ctx.scale(rx, ry);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "rgba(204, 232, 233, .26)";
  for (let i = 0; i < 90; i += 1) ctx.fillRect(rand() * 512, 22 + rand() * 212, 4 + rand() * 24, 1);
  texture.update(false);
  return texture;
}

const atmosphere = MeshBuilder.CreateSphere("elysium-atmosphere", { diameter: PLANET_RADIUS * 2.08, segments: 28 }, scene);
const atmosphereMaterial = new StandardMaterial("atmosphere-shell", scene);
atmosphereMaterial.emissiveColor = new Color3(0.02, 0.18, 0.3);
atmosphereMaterial.diffuseColor = new Color3(0.04, 0.28, 0.45);
atmosphereMaterial.alpha = 0.12;
atmosphereMaterial.backFaceCulling = false;
atmosphere.material = atmosphereMaterial;
atmosphere.isPickable = false;

const moon = MeshBuilder.CreateSphere("nyx", { diameter: 30, segments: 20 }, scene);
moon.position.set(-310, 142, -400);
moon.material = createPbr("moon-rock", new Color3(0.28, 0.3, 0.32), 0.98, 0.02);
moon.metadata = { entityId: simulation.moon.id, kind: "planet", name: simulation.moon.name };

function createPbr(name: string, color: Color3, roughness: number, metallic: number) {
  const material = new PBRMaterial(name, scene);
  material.albedoColor = color;
  material.roughness = roughness;
  material.metallic = metallic;
  return material;
}

const station = new Mesh("asterion-station", scene);
const stationHull = createPbr("asterion-alloy", new Color3(0.3, 0.57, 0.66), 0.32, 0.78);
const stationLight = new StandardMaterial("asterion-cyan-lights", scene);
stationLight.emissiveColor = new Color3(0.035, 0.44, 0.63);
const ring = MeshBuilder.CreateTorus("asterion-ring", { diameter: 34, thickness: 1.2, tessellation: 40 }, scene);
ring.parent = station;
ring.rotation.x = Math.PI * 0.47;
ring.material = stationHull;
for (let i = 0; i < 8; i += 1) {
  const angle = i * Math.PI / 4;
  const block = MeshBuilder.CreateBox(`asterion-habitat-${i}`, { width: 4.5, height: 1.25, depth: 2.4 }, scene);
  block.parent = station;
  block.position.set(Math.cos(angle) * 15.4, Math.sin(angle) * 15.4, 0);
  block.rotation.z = angle;
  block.material = i % 2 ? stationHull : stationLight;
  const panel = MeshBuilder.CreateBox(`asterion-array-${i}`, { width: 5.2, height: 0.16, depth: 1.5 }, scene);
  panel.parent = station;
  panel.position.set(Math.cos(angle) * 20, Math.sin(angle) * 20, 0);
  panel.rotation.z = angle;
  panel.material = stationLight;
}
const stationHub = MeshBuilder.CreateCylinder("asterion-central-hub", { height: 4, diameter: 5, tessellation: 12 }, scene);
stationHub.parent = station;
stationHub.material = stationHull;
station.position.set(130, 0, 0);
station.rotation.y = Math.PI / 2;
station.metadata = { entityId: simulation.station.id, kind: "station", name: simulation.station.name };

const ship = new Mesh("pathfinder", scene);
const shipMaterial = createPbr("pathfinder-hull", new Color3(0.62, 0.8, 0.84), 0.27, 0.72);
const hull = MeshBuilder.CreateCylinder("pathfinder-body", {
  height: 10.4,
  diameterTop: 0.3,
  diameterBottom: 4.4,
  tessellation: 7
}, scene);
hull.parent = ship;
hull.rotation.x = Math.PI / 2;
hull.material = shipMaterial;
const canopy = MeshBuilder.CreateSphere("pathfinder-canopy", { diameter: 2.3, segments: 10 }, scene);
canopy.parent = ship;
canopy.position.set(0, 1.1, -1.5);
canopy.scaling.set(0.78, 0.65, 1.1);
canopy.material = createPbr("pathfinder-glass", new Color3(0.08, 0.4, 0.56), 0.16, 0.25);
for (const side of [-1, 1]) {
  const wing = MeshBuilder.CreateBox(`pathfinder-wing-${side}`, { width: 7, height: 0.3, depth: 2 }, scene);
  wing.parent = ship;
  wing.position.set(side * 2.9, 0, 1.55);
  wing.material = shipMaterial;
  const glow = new StandardMaterial(`pathfinder-engine-glow-${side}`, scene);
  glow.emissiveColor = new Color3(0.05, 0.45, 0.8);
  const nozzle = MeshBuilder.CreateCylinder(`pathfinder-nozzle-${side}`, { height: 1.5, diameterTop: 0.9, diameterBottom: 0.3, tessellation: 8 }, scene);
  nozzle.parent = ship;
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.set(side * 1.1, -0.25, 5.3);
  nozzle.material = glow;
}
ship.metadata = { entityId: simulation.ship.id, kind: "spacecraft", name: "Pathfinder" };

const debrisMaterial = createPbr("debris-rock", new Color3(0.36, 0.4, 0.42), 0.92, 0.12);
const componentMaterial = createPbr("construction-material", new Color3(0.48, 0.68, 0.72), 0.44, 0.66);
const projectileMaterial = new StandardMaterial("kinetic-glow", scene);
projectileMaterial.emissiveColor = new Color3(1, 0.3, 0.06);
projectileMaterial.diffuseColor = new Color3(0.8, 0.17, 0.02);

const meshes = new Map<string, Mesh>();
const entityMeshes = new Map<string, Mesh>();
const dynamicNames = new Map<string, AbstractMesh>();
const debrisMeshes = new Map<string, Mesh>();
const sceneGroups = {
  planet: [planet, atmosphere, moon] as AbstractMesh[],
  ship: [ship] as AbstractMesh[],
  station: [station] as AbstractMesh[],
  structures: [] as AbstractMesh[],
  dynamic: [] as AbstractMesh[]
};
meshes.set(simulation.planet.id, planet);
meshes.set(simulation.moon.id, moon);
meshes.set(simulation.station.id, station);
meshes.set(simulation.ship.id, ship);
dynamicNames.set(simulation.station.id, station);
dynamicNames.set(simulation.ship.id, ship);

function makeDynamicMesh(entity: PhysicsEntity) {
  let mesh: Mesh;
  if (entity.kind === "spacecraft") mesh = ship;
  else if (entity.kind === "station") mesh = station;
  else if (entity.kind === "projectile") {
    mesh = MeshBuilder.CreateSphere(entity.id, { diameter: 0.9, segments: 8 }, scene);
    mesh.material = projectileMaterial;
  } else if (entity.kind === "debris") {
    mesh = MeshBuilder.CreateIcoSphere(entity.id, { radius: entity.radius, subdivisions: 1 }, scene);
    mesh.material = debrisMaterial;
    debrisMeshes.set(entity.id, mesh);
  } else {
    mesh = MeshBuilder.CreateBox(entity.id, componentDimensions(entity.materialKey), scene);
    mesh.material = componentMaterial;
    sceneGroups.structures.push(mesh);
  }
  mesh.metadata = { entityId: entity.id, kind: entity.kind, name: entity.name };
  meshes.set(entity.id, mesh);
  entityMeshes.set(entity.id, mesh);
  if (entity.kind === "debris" || entity.kind === "projectile") sceneGroups.dynamic.push(mesh);
  return mesh;
}

function componentDimensions(kind: string) {
  if (kind === "panel") return { width: 8, height: 0.6, depth: 7 };
  if (kind === "hub") return { size: 4.8 };
  if (kind === "strut") return { width: 10, height: 1.3, depth: 1.3 };
  return { size: 3 };
}

function syncBodies() {
  for (const entity of simulation.entities.values()) {
    let mesh = entityMeshes.get(entity.id);
    if (!mesh) mesh = makeDynamicMesh(entity);
    const position = entity.body?.translation();
    const rotation = entity.body?.rotation();
    if (position) mesh.position.set(position.x, position.y, position.z);
    if (rotation) mesh.rotationQuaternion = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  }
  for (const [idValue, mesh] of entityMeshes) {
    if (simulation.entities.has(idValue)) continue;
    if (mesh !== ship && mesh !== station) mesh.dispose(false, true);
    entityMeshes.delete(idValue);
    meshes.delete(idValue);
    debrisMeshes.delete(idValue);
    for (const group of [sceneGroups.structures, sceneGroups.dynamic]) {
      const index = group.indexOf(mesh);
      if (index >= 0) group.splice(index, 1);
    }
  }
}
syncBodies();

const starMaterial = new StandardMaterial("stellar-light", scene);
starMaterial.emissiveColor = new Color3(0.53, 0.74, 0.87);
starMaterial.disableLighting = true;
const stars = MeshBuilder.CreateSphere("star-field", { diameter: 0.72, segments: 4 }, scene);
stars.material = starMaterial;
stars.isPickable = false;
const starMatrices = new Float32Array(680 * 16);
let starSeed = 0x1e1d01;
const randomStar = () => {
  starSeed = Math.imul(starSeed ^ starSeed >>> 15, 1 | starSeed);
  starSeed ^= starSeed + Math.imul(starSeed ^ starSeed >>> 7, 61 | starSeed);
  return ((starSeed ^ starSeed >>> 14) >>> 0) / 4294967296;
};
for (let index = 0; index < 680; index += 1) {
  const matrix = Matrix.Compose(
    new Vector3(0.45 + randomStar() * 1.8, 0.45 + randomStar() * 1.8, 0.45 + randomStar() * 1.8),
    Quaternion.Identity(),
    new Vector3((randomStar() - 0.5) * 2800, (randomStar() - 0.5) * 1900, (randomStar() - 0.5) * 2800)
  );
  matrix.copyToArray(starMatrices, index * 16);
}
stars.thinInstanceSetBuffer("matrix", starMatrices, 16, true);
const asteroidField = MeshBuilder.CreateIcoSphere("asteroid-belt", { radius: 1, subdivisions: 1 }, scene);
asteroidField.material = debrisMaterial;
asteroidField.isPickable = false;
const asteroidMatrices = new Float32Array(340 * 16);
for (let index = 0; index < 340; index += 1) {
  const theta = index * 2.399963;
  const radius = 108 + (index % 17) * 2.15;
  Matrix.Compose(
    new Vector3(...[0.45 + index % 6 * 0.17, 0.45 + index % 6 * 0.17, 0.45 + index % 6 * 0.17]),
    Quaternion.RotationYawPitchRoll(index * 0.11, index * 0.07, index * 0.17),
    new Vector3(Math.cos(theta) * radius, (index % 9 - 4) * 1.7, Math.sin(theta) * radius)
  ).copyToArray(asteroidMatrices, index * 16);
}
asteroidField.thinInstanceSetBuffer("matrix", asteroidMatrices, 16, true);

let shadowGenerator: ShadowGenerator | null = null;
function configureShadows(enabled: boolean) {
  if (enabled && !shadowGenerator) {
    shadowGenerator = new ShadowGenerator(innerWidth < 800 ? 256 : 512, sun);
    shadowGenerator.usePercentageCloserFiltering = true;
    shadowGenerator.addShadowCaster(ship);
    shadowGenerator.addShadowCaster(station);
    planet.receiveShadows = true;
  } else if (!enabled && shadowGenerator) {
    shadowGenerator.dispose();
    shadowGenerator = null;
  }
}
const shadowsToggle = id<HTMLInputElement>("shadowsToggle");
const mobileLayout = matchMedia("(pointer: coarse)").matches || innerWidth <= 800;
shadowsToggle.checked = !mobileLayout;
configureShadows(shadowsToggle.checked);
shadowsToggle.addEventListener("change", () => configureShadows(shadowsToggle.checked));
const starsToggle = id<HTMLInputElement>("starsToggle");
starsToggle.addEventListener("change", () => {
  stars.isVisible = starsToggle.checked;
  asteroidField.isVisible = starsToggle.checked;
});

let targetId: string | null = simulation.stationModuleIds[1];
let selectedId: string | null = targetId;
let cameraMode: CameraMode = "CHASE";
let freeYaw = 0.4;
let freePitch = 1.1;
let freeDistance = 32;
let constructionKind: ComponentType | null = null;
let constructionPreview: Mesh | null = null;
let constructionIndex = 0;
let paused = false;
let scenario: Scenario | "playable" = "playable";
let notificationTimer = 0;

function record(idValue: string): DominionEntityState | null {
  return simulation.snapshots().find((item) => item.id === idValue) ?? null;
}
function positionOf(idValue: string) {
  const item = simulation.entities.get(idValue);
  if (item?.body) {
    const p = item.body.translation();
    return new Vector3(p.x, p.y, p.z);
  }
  return meshes.get(idValue)?.getAbsolutePosition().clone() ?? null;
}
function shipPosition() {
  const p = simulation.ship.body!.translation();
  return new Vector3(p.x, p.y, p.z);
}
function shipForward() {
  const q = simulation.ship.body!.rotation();
  return Vector3.Forward(false).rotateByQuaternionToRef(new Quaternion(q.x, q.y, q.z, q.w), new Vector3()).normalize();
}
function distanceText(value: number) {
  return value > 1000 ? `${(value / 1000).toFixed(1)} km` : `${value.toFixed(0)} m`;
}
function escapeText(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
function announce(message: string) {
  const element = id<HTMLDivElement>("notification");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(notificationTimer);
  notificationTimer = window.setTimeout(() => element.classList.remove("show"), 2000);
}

function setTarget(nextId: string | null) {
  targetId = nextId;
  selectedId = nextId;
  updateSelection();
  renderContacts();
  updateTargetReticle();
}
function updateSelection() {
  const text = id<HTMLDivElement>("targetInfo");
  if (!selectedId) {
    text.innerHTML = '<span class="muted">NO TARGET DESIGNATED</span>';
    return;
  }
  const item = record(selectedId);
  const point = positionOf(selectedId);
  if (!item || !point) {
    text.innerHTML = '<span class="muted">CONTACT OUT OF SENSOR RANGE</span>';
    return;
  }
  const distance = Vector3.Distance(shipPosition(), point);
  text.textContent = `${item.name.toUpperCase()} · ${item.kind.toUpperCase()}\n${distanceText(distance)} · INT ${item.integrity.toFixed(0)}% · MASS ${item.mass.toFixed(1)} t${item.detached ? "\nDETACHED / FREE BODY" : ""}`;
}

function contactItems() {
  const ship = shipPosition();
  return [...simulation.snapshots()]
    .map((item) => ({ item, point: positionOf(item.id) }))
    .filter((entry): entry is { item: DominionEntityState; point: Vector3 } => entry.point !== null)
    .map(({ item, point }) => ({ item, distance: Vector3.Distance(ship, point) }))
    .filter((entry) => entry.distance < 700)
    .sort((a, b) => a.distance - b.distance);
}

function renderContacts() {
  const contacts = contactItems();
  id<HTMLSpanElement>("contactCount").textContent = String(contacts.length).padStart(2, "0");
  const rows = contacts.filter(({ item }) => item.id !== simulation.ship.id).slice(0, 7);
  renderContactRows(id<HTMLDivElement>("contactList"), contacts.filter(({ item }) => item.id !== simulation.ship.id).slice(0, 5), false);
  renderNavigation(contacts);
  renderTactical(rows);
}

function renderNavigation(contacts = contactItems()) {
  const position = simulation.ship.body!.translation();
  const content = id<HTMLDivElement>("navigationContent");
  if (!content.querySelector("#navigationSummary")) {
    content.innerHTML = '<div id="navigationSummary"></div><div id="navigationContacts"></div>';
  }
  id<HTMLDivElement>("navigationSummary").innerHTML =
    `<div class="contact-detail"><span>SHIP POSITION</span><b>${positionText(position)}</b></div>` +
    `<div class="contact-detail"><span>CAMERA</span><b>${cameraMode}</b></div>` +
    `<div class="contact-detail"><span>CONTACTS</span><b>${contacts.length}</b></div>` +
    `<div class="contact-detail"><span>ORBIT</span><b>${orbitZone()}</b></div>`;
  renderContactRows(
    id<HTMLDivElement>("navigationContacts"),
    contacts.filter(({ item }) => item.id !== simulation.ship.id),
    false
  );
}
function renderTactical(contacts = contactItems()) {
  renderContactRows(
    id<HTMLDivElement>("tacticalContent"),
    contacts.filter(({ item }) => item.id !== simulation.ship.id),
    true
  );
}
function renderContactRows(
  container: HTMLDivElement,
  entries: ReturnType<typeof contactItems>,
  showIntegrity: boolean
) {
  const existing = new Map(
    [...container.querySelectorAll<HTMLButtonElement>(":scope > button[data-target]")]
      .map((button) => [button.dataset.target!, button])
  );
  const ids = entries.map(({ item }) => item.id);
  if (existing.size !== ids.length || ids.some((idValue) => !existing.has(idValue))) {
    container.innerHTML = entries.map(({ item }) =>
      `<button class="contact-row" data-target="${escapeText(item.id)}">` +
      `<span class="contact-glyph">${item.kind === "planet" ? "◉" : item.kind === "spacecraft" ? "△" : item.kind === "debris" ? "·" : "◇"}</span>` +
      `<span>${escapeText(item.name)}</span><small></small></button>`
    ).join("") || '<span class="muted">NO CONTACTS</span>';
    for (const button of container.querySelectorAll<HTMLButtonElement>(":scope > button[data-target]")) {
      existing.set(button.dataset.target!, button);
    }
  }
  for (const { item, distance } of entries) {
    const button = existing.get(item.id);
    if (!button) continue;
    button.classList.toggle("selected", targetId === item.id);
    const detail = button.querySelector("small");
    if (detail) detail.textContent = `${showIntegrity ? `${item.integrity.toFixed(0)}% · ` : ""}${distanceText(distance)}`;
  }
}
function positionText(p: { x: number; y: number; z: number }) {
  return `${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(0)} m`;
}
function orbitZone() {
  const p = shipPosition();
  const altitude = p.length() - PLANET_RADIUS;
  return altitude < 5 ? "LOW ORBIT" : altitude < 50 ? "INNER ORBIT" : "TRANSFER SPACE";
}

function renderSystems() {
  const target = targetId ? record(targetId) : null;
  id<HTMLDivElement>("systemsContent").innerHTML =
    `<div class="contact-detail"><span>VESSEL</span><b>PATHFINDER-01</b></div>` +
    `<div class="contact-detail"><span>HULL INTEGRITY</span><b>${simulation.hull.toFixed(0)} / 100</b></div>` +
    `<div class="contact-detail"><span>SHIELD CHARGE</span><b>${simulation.shield.toFixed(0)} / 100</b></div>` +
    `<div class="contact-detail"><span>REACTOR OUTPUT</span><b>${simulation.power.toFixed(0)}% · 100 MW</b></div>` +
    `<div class="contact-detail"><span>ENGINE</span><b>VECTOR THRUST / ONLINE</b></div>` +
    `<div class="contact-detail"><span>WEAPON</span><b>KINETIC / READY</b></div>` +
    `<div class="contact-detail"><span>STRUCTURAL LINKS</span><b>${simulation.jointCount}</b></div>` +
    `<div class="contact-detail"><span>TARGET</span><b>${target ? escapeText(target.name) : "NONE"}</b></div>`;
}

function updateTargetReticle() {
  const el = id<HTMLDivElement>("targetReticle");
  if (!targetId) {
    el.style.display = "none";
    id<HTMLSpanElement>("targetReadout").textContent = "TARGET: NONE";
    return;
  }
  const targetPosition = positionOf(targetId);
  if (!targetPosition) return;
  const distance = Vector3.Distance(shipPosition(), targetPosition);
  const targetRecord = record(targetId);
  id<HTMLSpanElement>("targetReadout").textContent = `TARGET: ${targetRecord?.name.toUpperCase() ?? "CONTACT"} · ${distanceText(distance)}`;
  const projected = Vector3.Project(
    targetPosition,
    Matrix.Identity(),
    scene.getTransformMatrix(),
    camera.viewport.toGlobal(activeEngine.getRenderWidth(), activeEngine.getRenderHeight())
  );
  const bounds = canvas.getBoundingClientRect();
  if (projected.z >= 0 && projected.z <= 1) {
    el.style.left = `${bounds.left + projected.x / activeEngine.getRenderWidth() * bounds.width}px`;
    el.style.top = `${bounds.top + projected.y / activeEngine.getRenderHeight() * bounds.height}px`;
    el.style.display = "block";
  } else el.style.display = "none";
}

function drawRadar(now: number) {
  const radar = id<HTMLCanvasElement>("radar");
  const ctx = radar.getContext("2d");
  if (!ctx) return;
  const w = radar.width, h = radar.height, cx = w / 2, cy = h / 2;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "rgba(2, 12, 18, .92)";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(86, 175, 192, .22)";
  ctx.lineWidth = 1;
  for (const radius of [18, 36, 54]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  const origin = shipPosition();
  for (const { item } of contactItems()) {
    if (item.id === simulation.ship.id) continue;
    const point = positionOf(item.id);
    if (!point) continue;
    const x = cx + (point.x - origin.x) / 150 * 58;
    const y = cy + (point.z - origin.z) / 150 * 58;
    if (x < 3 || y < 3 || x > w - 3 || y > h - 3) continue;
    ctx.fillStyle = item.id === targetId ? "#ffbd67" : "#62dced";
    ctx.fillRect(x - 2, y - 2, 4, 4);
  }
  ctx.fillStyle = "#78efc2";
  ctx.beginPath();
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
  ctx.fill();
  const sweep = now % 3000 / 3000 * Math.PI * 2;
  ctx.strokeStyle = "rgba(72, 226, 218, .24)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweep) * 57, cy + Math.sin(sweep) * 57);
  ctx.stroke();
}

function setCameraMode(mode: CameraMode) {
  cameraMode = mode;
  id<HTMLButtonElement>("cameraButton").textContent = mode;
  renderNavigation();
  announce(`${mode} CAMERA`);
}

const cameraTarget = new Vector3();
const desiredPosition = new Vector3();
const tempVector = new Vector3();
function updateCamera(dt: number) {
  const pos = shipPosition();
  const forward = shipForward();
  const q = simulation.ship.body!.rotation();
  const up = Vector3.Up().rotateByQuaternionToRef(new Quaternion(q.x, q.y, q.z, q.w), tempVector).clone();
  if (cameraMode === "CHASE") {
    const inward = pos.lengthSquared() > 0 ? pos.negate().normalize() : Vector3.Zero();
    cameraTarget.copyFrom(pos).addInPlace(forward.scale(4)).addInPlace(inward.scale(12));
    desiredPosition.copyFrom(pos).addInPlace(forward.scale(-36)).addInPlace(up.scale(11));
    camera.position = Vector3.Lerp(camera.position, desiredPosition, 1 - Math.exp(-5.4 * dt));
    camera.setTarget(Vector3.Lerp(camera.getTarget(), cameraTarget, 1 - Math.exp(-7 * dt)));
  } else if (cameraMode === "COCKPIT") {
    desiredPosition.copyFrom(pos).addInPlace(up.scale(0.8)).addInPlace(forward.scale(1.1));
    cameraTarget.copyFrom(pos).addInPlace(forward.scale(40));
    camera.position = Vector3.Lerp(camera.position, desiredPosition, 1 - Math.exp(-8 * dt));
    camera.setTarget(Vector3.Lerp(camera.getTarget(), cameraTarget, 1 - Math.exp(-8 * dt)));
  } else {
    const targetPosition = targetId ? positionOf(targetId) : null;
    if (targetPosition) cameraTarget.copyFrom(targetPosition);
    else cameraTarget.copyFrom(pos);
    const horizontal = freeDistance * Math.cos(freePitch);
    desiredPosition.set(
      cameraTarget.x + Math.sin(freeYaw) * horizontal,
      cameraTarget.y + Math.sin(freePitch) * freeDistance,
      cameraTarget.z + Math.cos(freeYaw) * horizontal
    );
    camera.position = Vector3.Lerp(camera.position, desiredPosition, 1 - Math.exp(-5 * dt));
    camera.setTarget(Vector3.Lerp(camera.getTarget(), cameraTarget, 1 - Math.exp(-6 * dt)));
  }
  stars.position.copyFrom(pos);
}

const panels = ["navigation", "systems", "tactical", "construction", "performance"];
const panelElementIds: Record<string, string> = {
  navigation: "navigationPanel",
  systems: "systemsPanel",
  tactical: "tacticalPanel",
  construction: "constructionPanel",
  performance: "performanceDrawer"
};
function showPanel(name: string | null) {
  for (const panel of panels) {
    id<HTMLElement>(panelElementIds[panel]).hidden = panel !== name;
    document.querySelector<HTMLButtonElement>(`[data-panel="${panel}"]`)?.setAttribute("aria-pressed", String(panel === name));
  }
  if (name === "systems") renderSystems();
  if (name === "navigation" || name === "tactical") renderContacts();
}
document.querySelector(".tabs")!.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-panel]");
  if (!button?.dataset.panel) return;
  const panel = button.dataset.panel;
  showPanel(id<HTMLElement>(panelElementIds[panel]).hidden ? panel : null);
});
document.querySelectorAll<HTMLButtonElement>(".drawer-close").forEach((button) => button.addEventListener("click", () => showPanel(null)));
document.querySelector(".panel-close")!.addEventListener("click", () => {
  id<HTMLElement>("leftPanel").hidden = !id<HTMLElement>("leftPanel").hidden;
});
document.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-target]");
  if (button?.dataset.target) setTarget(button.dataset.target);
});
id<HTMLButtonElement>("clearTarget").addEventListener("click", () => setTarget(null));

function togglePause() {
  paused = !paused;
  simulation.setPaused(paused);
  id<HTMLButtonElement>("pauseButton").textContent = paused ? "▶" : "Ⅱ";
  id<HTMLElement>("pausedOverlay").hidden = !paused;
  announce(paused ? "SIMULATION PAUSED" : "SIMULATION RESUMED");
}
id<HTMLButtonElement>("pauseButton").addEventListener("click", togglePause);
id<HTMLButtonElement>("resumeButton").addEventListener("click", togglePause);
id<HTMLButtonElement>("cameraButton").addEventListener("click", () => {
  const modes: CameraMode[] = ["CHASE", "COCKPIT", "FREE"];
  setCameraMode(modes[(modes.indexOf(cameraMode) + 1) % modes.length]);
});

let pointers = new Map<number, { x: number; y: number }>();
let dragPointer = -1;
let dragged = false;
let lastPinch = 0;
function selectAt(clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect();
  const hit = scene.pick(clientX - rect.left, clientY - rect.top, (mesh) => mesh.isPickable && !mesh.metadata?.preview);
  let mesh = hit?.pickedMesh ?? null;
  while (mesh && !mesh.metadata?.entityId && mesh.parent instanceof AbstractMesh) mesh = mesh.parent;
  const pickedId = mesh?.metadata?.entityId as string | undefined;
  if (pickedId) {
    setTarget(pickedId);
    announce(`TARGET ACQUIRED · ${record(pickedId)?.name.toUpperCase() ?? "OBJECT"}`);
  } else if (!hit?.hit) setTarget(null);
}
canvas.addEventListener("pointerdown", (event) => {
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  canvas.setPointerCapture(event.pointerId);
  if (pointers.size === 1) {
    dragPointer = event.pointerId;
    dragged = false;
  }
});
canvas.addEventListener("pointermove", (event) => {
  const prior = pointers.get(event.pointerId);
  if (!prior) return;
  const dx = event.clientX - prior.x, dy = event.clientY - prior.y;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch) freeDistance = Math.max(9, Math.min(800, freeDistance * lastPinch / Math.max(1, d)));
    lastPinch = d;
    dragged = true;
    return;
  }
  if (event.pointerId !== dragPointer) return;
  if (Math.abs(dx) + Math.abs(dy) > 2) dragged = true;
  freeYaw -= dx * 0.004;
  freePitch = Math.max(-1.3, Math.min(1.3, freePitch - dy * 0.004));
  if (cameraMode !== "FREE" && dragged) cameraMode = "FREE";
});
canvas.addEventListener("pointerup", (event) => {
  if (pointers.size === 1 && !dragged) selectAt(event.clientX, event.clientY);
  pointers.delete(event.pointerId);
  lastPinch = 0;
});
canvas.addEventListener("pointercancel", (event) => {
  pointers.delete(event.pointerId);
  lastPinch = 0;
});
canvas.addEventListener("wheel", (event) => {
  freeDistance = Math.max(9, Math.min(800, freeDistance * Math.exp(event.deltaY * 0.001)));
  if (cameraMode !== "FREE") cameraMode = "FREE";
}, { passive: true });

const flight = {
  move: { x: 0, y: 0 },
  turn: { x: 0, y: 0 },
  boost: false
};
function setupStick(element: HTMLElement, callback: (x: number, y: number) => void) {
  const knob = element.querySelector<HTMLElement>(".stick-knob")!;
  let pointer = -1;
  const update = (event: PointerEvent) => {
    const rect = element.getBoundingClientRect();
    const radius = rect.width * 0.38;
    let x = (event.clientX - rect.left - rect.width / 2) / radius;
    let y = (event.clientY - rect.top - rect.height / 2) / radius;
    const length = Math.hypot(x, y);
    if (length > 1) { x /= length; y /= length; }
    knob.style.transform = `translate(${x * radius * 0.72}px, ${y * radius * 0.72}px)`;
    callback(x, y);
  };
  element.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    pointer = event.pointerId;
    element.setPointerCapture(pointer);
    update(event);
  });
  element.addEventListener("pointermove", (event) => { if (event.pointerId === pointer) update(event); });
  const stop = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    pointer = -1;
    knob.style.transform = "";
    callback(0, 0);
  };
  element.addEventListener("pointerup", stop);
  element.addEventListener("pointercancel", stop);
}
setupStick(id("moveStick"), (x, y) => { flight.move.x = x; flight.move.y = y; });
setupStick(id("rotationStick"), (x, y) => { flight.turn.x = x; flight.turn.y = y; });
id<HTMLButtonElement>("boostButton").addEventListener("pointerdown", () => { flight.boost = true; });
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
  id<HTMLButtonElement>("boostButton").addEventListener(name, () => { flight.boost = false; });
}

const keys = new Set<string>();
window.addEventListener("keydown", (event) => {
  if (/INPUT|SELECT|TEXTAREA/.test((event.target as HTMLElement)?.tagName ?? "")) return;
  keys.add(event.code);
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  if (event.code === "KeyP" && !event.repeat) togglePause();
  if (event.code === "KeyC" && !event.repeat) {
    const modes: CameraMode[] = ["CHASE", "COCKPIT", "FREE"];
    setCameraMode(modes[(modes.indexOf(cameraMode) + 1) % modes.length]);
  }
  if (event.code === "KeyF" && !event.repeat) fireWeapon();
});
window.addEventListener("keyup", (event) => keys.delete(event.code));
window.addEventListener("blur", () => keys.clear());

function updateFlightInput() {
  const x = flight.move.x + Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
  const y = -flight.move.y + Number(keys.has("KeyE")) - Number(keys.has("KeyQ"));
  const z = flight.move.y + Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
  const pitch = -flight.turn.y + Number(keys.has("ArrowDown")) - Number(keys.has("ArrowUp"));
  const yaw = -flight.turn.x + Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft"));
  const roll = Number(keys.has("KeyZ")) - Number(keys.has("KeyX"));
  const norm = Math.hypot(x, y, z) || 1;
  simulation.setFlightInput({ thrust: [x / norm, y / norm, z / norm], rotation: [pitch, yaw, roll], boost: flight.boost || keys.has("Space") });
}

function fireWeapon() {
  const pos = shipPosition();
  const forward = shipForward();
  const idValue = targetId && simulation.entities.has(targetId) && targetId !== simulation.planet.id
    ? simulation.fireAtTarget(targetId)
    : simulation.launchProjectile([pos.x, pos.y, pos.z], [forward.x, forward.y, forward.z]);
  syncBodies();
  announce(`KINETIC ROUND AWAY · ${idValue.toUpperCase()}`);
}
document.querySelectorAll<HTMLButtonElement>('[data-action="fire"]').forEach((button) => button.addEventListener("click", fireWeapon));
document.querySelectorAll<HTMLButtonElement>('[data-action="explosion"]').forEach((button) => {
  button.addEventListener("click", () => {
    const pos = targetId ? positionOf(targetId) ?? shipPosition() : shipPosition();
    simulation.explode([pos.x, pos.y, pos.z], 32, 3400);
    announce("IMPULSE EVENT · PHYSICAL RESPONSE ACTIVE");
  });
});
function recoverFlight() {
  simulation.resetFlight();
  setCameraMode("CHASE");
  announce("FLIGHT RECOVERED · SAFE ORBIT RESTORED");
}
document.querySelectorAll<HTMLButtonElement>('[data-action="reset"]').forEach((button) => button.addEventListener("click", recoverFlight));

function startConstruction(kind: ComponentType) {
  constructionKind = kind;
  constructionPreview?.dispose(false, true);
  constructionPreview = MeshBuilder.CreateBox("construction-preview", componentDimensions(kind), scene);
  const ghost = new StandardMaterial("construction-ghost", scene);
  ghost.diffuseColor = new Color3(0.12, 0.78, 0.9);
  ghost.emissiveColor = new Color3(0.04, 0.34, 0.48);
  ghost.alpha = 0.35;
  ghost.wireframe = true;
  constructionPreview.material = ghost;
  constructionPreview.isPickable = false;
  constructionPreview.metadata = { preview: true };
  id<HTMLButtonElement>("placeComponent").disabled = false;
  id<HTMLButtonElement>("cancelBuild").disabled = false;
  id<HTMLDivElement>("constructionStatus").textContent = `${kind.toUpperCase()} PREVIEW · TAP PLACE TO BUILD`;
  document.querySelectorAll<HTMLButtonElement>("[data-component]").forEach((button) =>
    button.setAttribute("aria-pressed", String(button.dataset.component === kind)));
  updatePreview();
}
function updatePreview() {
  if (!constructionPreview || !constructionKind) return;
  const pos = shipPosition().add(shipForward().scale(15));
  constructionPreview.position.copyFrom(pos);
  const q = simulation.ship.body!.rotation();
  constructionPreview.rotationQuaternion = new Quaternion(q.x, q.y, q.z, q.w);
}
function cancelConstruction() {
  constructionKind = null;
  constructionPreview?.dispose(false, true);
  constructionPreview = null;
  id<HTMLButtonElement>("placeComponent").disabled = true;
  id<HTMLButtonElement>("cancelBuild").disabled = true;
  document.querySelectorAll<HTMLButtonElement>("[data-component]").forEach((button) => button.setAttribute("aria-pressed", "false"));
}
function placeConstruction() {
  if (!constructionPreview || !constructionKind) return;
  const pos = constructionPreview.position;
  const q = simulation.ship.body!.rotation();
  const entity = simulation.construct({
    id: `build-${++constructionIndex}`,
    name: `${constructionKind.toUpperCase()} ${String(constructionIndex).padStart(2, "0")}`,
    position: [pos.x, pos.y, pos.z],
    rotation: [q.x, q.y, q.z, q.w],
    component: constructionKind,
    connectTo: simulation.ship.id
  });
  syncBodies();
  setTarget(entity.id);
  id<HTMLDivElement>("constructionStatus").textContent = `${entity.name} PLACED · ${entity.mass} t · JOINTED`;
  cancelConstruction();
  announce(`${entity.name.toUpperCase()} PLACED IN ORBIT`);
}
document.querySelectorAll<HTMLButtonElement>("[data-component]").forEach((button) => {
  button.addEventListener("click", () => startConstruction(button.dataset.component as ComponentType));
});
id<HTMLButtonElement>("placeComponent").addEventListener("click", placeConstruction);
id<HTMLButtonElement>("cancelBuild").addEventListener("click", cancelConstruction);
id<HTMLButtonElement>("removeComponent").addEventListener("click", () => {
  const entity = selectedId ? simulation.entities.get(selectedId) : null;
  if (!entity?.removable) return announce("SELECT A PLAYER-PLACED COMPONENT TO REMOVE");
  simulation.removeEntity(entity.id);
  setTarget(null);
  syncBodies();
  announce(`${entity.name.toUpperCase()} REMOVED`);
});
id<HTMLButtonElement>("breakConnection").addEventListener("click", () => {
  const entity = selectedId ? simulation.entities.get(selectedId) : null;
  const joint = entity?.jointIds[0] ?? simulation.brokenJoints[0];
  if (!joint) return announce("NO STRUCTURAL CONNECTION TO BREAK");
  simulation.breakJoint(joint);
  announce("STRUCTURAL JOINT RELEASED · FREE BODY ACTIVE");
});

let benchmark = false;
let benchmarkStarted = 0;
let benchmarkFrameTimes: number[] = [];
let benchmarkPhysicsTimes: number[] = [];
let benchmarkScenario: Scenario = "station";
function setScenario(value: Scenario) {
  scenario = value;
  const debris = value === "debris10" ? 10 : value === "debris50" ? 50 : value === "debris100" ? 100 : 0;
  simulation.configureBenchmarkStage(value);
  const isEmpty = value === "empty";
  const isFullScene = value.startsWith("debris");
  const showPlanet = !isEmpty;
  const showShip = ["ship", "station", "debris10", "debris50", "debris100"].includes(value);
  const showStation = ["station", "debris10", "debris50", "debris100"].includes(value);
  planet.isVisible = showPlanet;
  atmosphere.isVisible = showPlanet;
  moon.isVisible = isFullScene;
  station.isVisible = showStation;
  ship.isVisible = showShip;
  sceneGroups.structures.forEach((mesh) => { mesh.isVisible = showStation; });
  sceneGroups.dynamic.forEach((mesh) => { mesh.isVisible = value.startsWith("debris"); });
  asteroidField.isVisible = isFullScene && starsToggle.checked;
  stars.isVisible = showPlanet && starsToggle.checked;
  freeDistance = value === "empty" ? 25 : 180;
  cameraTarget.set(0, 0, 0);
  syncBodies();
  announce(`CONTROLLED SCENE · ${value.toUpperCase()}`);
}
function restorePlayable() {
  scenario = "station";
  simulation.resetBase();
  simulation.configureBenchmarkStage("debris10");
  paused = false;
  simulation.setPaused(false);
  id<HTMLButtonElement>("pauseButton").textContent = "Ⅱ";
  id<HTMLElement>("pausedOverlay").hidden = true;
  planet.isVisible = atmosphere.isVisible = moon.isVisible = true;
  station.isVisible = ship.isVisible = true;
  sceneGroups.structures.forEach((mesh) => { mesh.isVisible = true; });
  sceneGroups.dynamic.forEach((mesh) => { mesh.isVisible = true; });
  asteroidField.isVisible = starsToggle.checked;
  stars.isVisible = true;
  syncBodies();
  setCameraMode("CHASE");
}

function endBenchmark() {
  benchmark = false;
  const values = [...benchmarkFrameTimes].sort((a, b) => a - b);
  const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const p95 = values.length ? values[Math.min(values.length - 1, Math.floor(values.length * 0.95))] : 0;
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  const result: BenchResult = {
    scenario: benchmarkScenario,
    renderer: rendererName,
    viewport: `${innerWidth}x${innerHeight}`,
    samples: values.length,
    averageFps: mean ? 1000 / mean : 0,
    minimumFps: values.length ? 1000 / Math.max(...values) : 0,
    p95FrameMs: p95,
    averagePhysicsMs: benchmarkPhysicsTimes.length
      ? benchmarkPhysicsTimes.reduce((a, b) => a + b, 0) / benchmarkPhysicsTimes.length : 0,
    maxPhysicsMs: benchmarkPhysicsTimes.length ? Math.max(...benchmarkPhysicsTimes) : 0,
    activeBodies: simulation.metrics.activeBodies,
    activeMeshes: scene.getActiveMeshes().length,
    averageDrawCalls: benchmarkDrawCalls.length
      ? benchmarkDrawCalls.reduce((a, b) => a + b, 0) / benchmarkDrawCalls.length : 0,
    maxDrawCalls: benchmarkDrawCalls.length ? Math.max(...benchmarkDrawCalls) : 0,
    heapMb: heap ? heap.usedJSHeapSize / 1048576 : null,
    visibility: document.visibilityState
  };
  const output = id<HTMLElement>("benchmarkOutput");
  output.textContent = `${JSON.stringify(result, null, 2)}\n\n` +
    (values.length < 60 ? "LOW SAMPLE COUNT: headless/browser throttling makes FPS inconclusive." : "Session measurement; not a physical iPad result.");
  const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `dominion-${benchmarkScenario}-${innerWidth}x${innerHeight}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 800);
}
id<HTMLButtonElement>("runBenchmark").addEventListener("click", () => {
  benchmarkScenario = id<HTMLSelectElement>("testScenario").value as Scenario;
  setScenario(benchmarkScenario);
  benchmarkFrameTimes = [];
  benchmarkPhysicsTimes = [];
  benchmarkDrawCalls = [];
  benchmarkStarted = performance.now();
  benchmark = true;
  showPanel("performance");
  id<HTMLElement>("benchmarkOutput").textContent = "Sampling the selected scene for 8 seconds…";
});
id<HTMLButtonElement>("restoreScene").addEventListener("click", restorePlayable);

const frameSamples: number[] = [];
let lastFrame = performance.now();
let lastHud = 0;
let lastPerformance = 0;
let lastRadar = 0;
let physicsDuration = 0;
function updateHud(now: number) {
  const body = simulation.ship.body!;
  const velocity = body.linvel();
  const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
  const heading = shipForward();
  const bearing = (Math.atan2(heading.x, -heading.z) * 180 / Math.PI + 360) % 360;
  const p = body.translation();
  id<HTMLElement>("shipVelocity").innerHTML = `${speed.toFixed(1)} <em>m/s</em>`;
  id<HTMLElement>("headingValue").textContent = `${bearing.toFixed(0).padStart(3, "0")}°`;
  id<HTMLElement>("positionValue").textContent = positionText(p);
  id<HTMLElement>("hullValue").textContent = `${simulation.hull.toFixed(0)}%`;
  id<HTMLElement>("shieldValue").textContent = `${simulation.shield.toFixed(0)}%`;
  id<HTMLElement>("powerValue").textContent = `${simulation.power.toFixed(0)}%`;
  id<HTMLElement>("hullBar").style.width = `${simulation.hull}%`;
  id<HTMLElement>("shieldBar").style.width = `${simulation.shield}%`;
  id<HTMLElement>("powerBar").style.width = `${simulation.power}%`;
  id<HTMLElement>("flightState").textContent = simulation.hull < 30 ? "DAMAGE" : speed > 120 ? "HIGH SPEED" : "NOMINAL";
  id<HTMLElement>("flightReadout").textContent = `${cameraMode} · ${speed.toFixed(1)} m/s · ${orbitZone()}`;
  if (now - lastHud > 440) {
    lastHud = now;
    updateSelection();
    renderContacts();
    renderSystems();
    updateTargetReticle();
  }
}
function updatePerformance(now: number, dtMs: number) {
  if (dtMs > 0 && dtMs < 1000) {
    frameSamples.push(dtMs);
    if (frameSamples.length > 100) frameSamples.shift();
    if (benchmark) {
      benchmarkFrameTimes.push(dtMs);
      benchmarkPhysicsTimes.push(physicsDuration);
    }
  }
  if (benchmark && now - benchmarkStarted >= 8000) endBenchmark();
  if (now - lastPerformance < 180) return;
  lastPerformance = now;
  const average = frameSamples.length ? frameSamples.reduce((a, b) => a + b, 0) / frameSamples.length : 0;
  id<HTMLElement>("fpsValue").textContent = `${average > 0 ? (1000 / average).toFixed(0) : "--"} FPS`;
  id<HTMLElement>("frameValue").textContent = `${average.toFixed(1)} ms`;
  id<HTMLElement>("physicsValue").textContent = `${simulation.metrics.lastStepMs.toFixed(2)} ms`;
  id<HTMLElement>("bodyCount").textContent = `${simulation.metrics.activeBodies}`;
  id<HTMLElement>("objectCount").textContent = `${scene.meshes.length}`;
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  id<HTMLElement>("memoryValue").textContent = memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : "N/A";
}

function renderFrame() {
  const now = performance.now();
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  const dtMs = now - lastFrame;
  lastFrame = now;
  updatePerformance(now, dtMs);
  if (!paused) {
    updateFlightInput();
    simulation.step(dt);
    physicsDuration = simulation.metrics.lastStepMs;
  }
  syncBodies();
  updateCamera(dt);
  if (constructionKind) updatePreview();
  updateHud(now);
  if (now - lastRadar > 120) {
    lastRadar = now;
    drawRadar(now);
  }
  scene.render();
}

id<HTMLElement>("engineInfo").textContent =
  `${rendererName} · RAPIER FIXED 60 HZ${webGpuFallbackReason ? " · WEBGL FALLBACK" : ""}`;
id<HTMLElement>("pausedOverlay").hidden = true;
renderContacts();
renderSystems();
window.addEventListener("resize", () => activeEngine.resize());
window.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && benchmark) {
    benchmark = false;
    id<HTMLElement>("benchmarkOutput").textContent = "Sample cancelled: browser hid the page.";
  }
});

const debug = window as DominionWindow;
debug.dominionDebug = {
  snapshot: () => ({ seed: "ELY-SYSTEM-01", elapsed: simulation.elapsed, paused, entities: simulation.snapshots() }),
  select: (value) => setTarget(value),
  fireAt: (value) => {
    const projectile = simulation.fireAtTarget(value);
    syncBodies();
    return projectile;
  },
  build: (kind) => {
    startConstruction(kind);
    placeConstruction();
    return selectedId ?? "";
  },
  remove: (value) => {
    simulation.removeEntity(value);
    syncBodies();
    if (targetId === value) setTarget(null);
  },
  damage: (value, amount) => simulation.applyDamage(value, amount),
  break: (jointId) => simulation.breakJoint(jointId),
  pause: (value) => {
    paused = value;
    simulation.setPaused(value);
    id<HTMLElement>("pausedOverlay").hidden = !value;
  },
  reset: () => {
    restorePlayable();
    simulation.resetFlight();
    setTarget(simulation.stationModuleIds[1]);
  },
  stage: setScenario
};
debug.dominionWorldState = debug.dominionDebug.snapshot();
activeEngine.runRenderLoop(renderFrame);
