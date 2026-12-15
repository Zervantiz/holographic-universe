import "./style.css";
import RAPIER from "@dimforge/rapier3d-compat";
import {
  AbstractMesh,
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  MeshBuilder,
  PBRMaterial,
  PointerEventTypes,
  Quaternion,
  Scene,
  ShadowGenerator,
  Vector3,
  WebGPUEngine
} from "@babylonjs/core";
import type { DominionEntityState, DominionWorldState } from "./shared";

interface PhysicalBody {
  id: string;
  kind: "debris" | "projectile" | "structure";
  mass: number;
  mesh: AbstractMesh;
  body: RAPIER.RigidBody;
}

interface BenchmarkResult {
  durationSeconds: number;
  mode: "webgpu" | "webgl";
  mobileViewport: boolean;
  pixelRatio: number;
  averageFps: number;
  minimumFps: number;
  averagePhysicsMs: number;
  maximumPhysicsMs: number;
  sampledFrames: number;
  physicalObjects: number;
  instancedFieldObjects: number;
  peakMemoryMb: number | null;
}

const canvas = document.querySelector<HTMLCanvasElement>("#renderCanvas")!;
const engineInfo = document.querySelector<HTMLDivElement>("#engineInfo")!;
const selectionText = document.querySelector<HTMLDivElement>("#selectionText")!;
const telemetryText = document.querySelector<HTMLDivElement>("#telemetryText")!;

let engine: Engine | WebGPUEngine;
let renderMode: "webgpu" | "webgl";
const webGpuSupported = Boolean((navigator as Navigator & { gpu?: unknown }).gpu);

if (webGpuSupported) {
  try {
    const webGpu = new WebGPUEngine(canvas, {
      antialias: true,
      adaptToDeviceRatio: true,
      powerPreference: "high-performance"
    });
    await webGpu.initAsync();
    engine = webGpu;
    renderMode = "webgpu";
  } catch {
    engine = new Engine(canvas, true, {
      antialias: true,
      adaptToDeviceRatio: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false
    }, true);
    renderMode = "webgl";
  }
} else {
  engine = new Engine(canvas, true, {
    antialias: true,
    adaptToDeviceRatio: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false
  }, true);
  renderMode = "webgl";
}

await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: 0, z: 0 });

const scene = new Scene(engine);
scene.clearColor = new Color4(0.008, 0.015, 0.025, 1);
scene.ambientColor = new Color3(0.12, 0.18, 0.24);
scene.useDelayedTextureLoading = true;

const camera = new ArcRotateCamera(
  "camera",
  -Math.PI * 0.18,
  Math.PI * 0.38,
  270,
  Vector3.Zero(),
  scene
);
camera.lowerRadiusLimit = 38;
camera.upperRadiusLimit = 950;
camera.wheelPrecision = 8;
camera.pinchPrecision = 18;
camera.panningSensibility = 800;
camera.attachControl(canvas, true);

new HemisphericLight("hemi", new Vector3(0, 1, 0.25), scene).intensity = 0.22;
const sun = new DirectionalLight("sun", new Vector3(-0.7, -0.45, -0.55), scene);
sun.position = new Vector3(180, 120, 140);
sun.intensity = 3.2;

const planetRadius = 80;
const planet = MeshBuilder.CreateSphere("planet", { diameter: planetRadius * 2, segments: 64 }, scene);
const planetMaterial = new PBRMaterial("planetPbr", scene);
planetMaterial.albedoColor = new Color3(0.09, 0.24, 0.42);
planetMaterial.roughness = 0.72;
planetMaterial.metallic = 0.05;
planetMaterial.emissiveColor = new Color3(0.025, 0.07, 0.12);
planet.material = planetMaterial;
planet.receiveShadows = true;

const atmosphere = MeshBuilder.CreateSphere("atmosphere", { diameter: planetRadius * 2.12, segments: 48 }, scene);
const atmosphereMaterial = new PBRMaterial("atmospherePbr", scene);
atmosphereMaterial.albedoColor = new Color3(0.12, 0.48, 0.82);
atmosphereMaterial.alpha = 0.24;
atmosphereMaterial.backFaceCulling = false;
atmosphereMaterial.emissiveColor = new Color3(0.04, 0.12, 0.22);
atmosphere.material = atmosphereMaterial;

const planetBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
world.createCollider(RAPIER.ColliderDesc.ball(planetRadius).setRestitution(0.22).setFriction(0.8), planetBody);

const station = MeshBuilder.CreateTorus("orbital-installation", {
  diameter: 34,
  thickness: 2.4,
  tessellation: 64
}, scene);
station.position.set(150, 18, 0);
station.rotation.x = Math.PI * 0.46;
const stationMaterial = new PBRMaterial("stationPbr", scene);
stationMaterial.albedoColor = new Color3(0.55, 0.78, 0.86);
stationMaterial.roughness = 0.32;
stationMaterial.metallic = 0.78;
station.material = stationMaterial;
station.metadata = { entityId: "orbital-installation", kind: "structure", name: "Asterion Orbital Ring" };

const stationBody = world.createRigidBody(
  RAPIER.RigidBodyDesc.fixed().setTranslation(150, 18, 0)
);
world.createCollider(RAPIER.ColliderDesc.ball(18).setFriction(0.5), stationBody);

const spacecraft = MeshBuilder.CreateBox("spacecraft", { width: 5, height: 2.2, depth: 10 }, scene);
spacecraft.position.set(0, 115, 0);
const spacecraftMaterial = new PBRMaterial("shipPbr", scene);
spacecraftMaterial.albedoColor = new Color3(0.68, 0.82, 0.88);
spacecraftMaterial.roughness = 0.28;
spacecraftMaterial.metallic = 0.82;
spacecraft.material = spacecraftMaterial;
spacecraft.metadata = { entityId: "spacecraft-dominion", kind: "spacecraft", name: "Dominion Pathfinder" };

const shipBody = world.createRigidBody(
  RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, 115, 0)
    .setLinearDamping(0.12)
    .setAngularDamping(0.3)
    .setAdditionalMass(180)
);
world.createCollider(
  RAPIER.ColliderDesc.cuboid(2.5, 1.1, 5).setRestitution(0.18).setFriction(0.5),
  shipBody
);

const shadowGenerator = new ShadowGenerator(1024, sun);
shadowGenerator.useContactHardeningShadow = true;
shadowGenerator.addShadowCaster(planet);
shadowGenerator.addShadowCaster(spacecraft);
shadowGenerator.addShadowCaster(station);

const physicalBodies: PhysicalBody[] = [
  { id: "spacecraft-dominion", kind: "structure", mass: 180, mesh: spacecraft, body: shipBody }
];

const debrisMaterial = new PBRMaterial("debrisPbr", scene);
debrisMaterial.albedoColor = new Color3(0.44, 0.48, 0.51);
debrisMaterial.roughness = 0.84;
debrisMaterial.metallic = 0.35;

for (let i = 0; i < 100; i += 1) {
  const radius = 2 + (i % 7) * 0.12;
  const debris = MeshBuilder.CreateBox(`physical-debris-${i}`, {
    width: radius,
    height: radius * (0.7 + (i % 3) * 0.12),
    depth: radius
  }, scene);
  const angle = i * 2.399963;
  const height = 115 + ((i * 37) % 72);
  const distance = 30 + (i % 12) * 5;
  debris.position.set(Math.cos(angle) * distance, height, Math.sin(angle) * distance);
  debris.material = debrisMaterial;
  debris.metadata = { entityId: `debris-${i}`, kind: "debris", name: `Physical Debris ${i + 1}` };
  shadowGenerator.addShadowCaster(debris);

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(debris.position.x, debris.position.y, debris.position.z)
      .setLinearDamping(0.04)
      .setAngularDamping(0.12)
      .setAdditionalMass(1.5 + (i % 5) * 0.5)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(radius * 0.5, radius * 0.35, radius * 0.5)
      .setRestitution(0.28)
      .setFriction(0.65),
    body
  );
  physicalBodies.push({ id: `debris-${i}`, kind: "debris", mass: 1.5 + (i % 5) * 0.5, mesh: debris, body });
}

const field = MeshBuilder.CreateIcoSphere("asteroid-field", { radius: 1.2, subdivisions: 1 }, scene);
const fieldMaterial = new PBRMaterial("fieldPbr", scene);
fieldMaterial.albedoColor = new Color3(0.25, 0.29, 0.31);
fieldMaterial.roughness = 0.95;
field.material = fieldMaterial;
field.isVisible = false;
const matrices: Float32Array[] = [];
for (let i = 0; i < 600; i += 1) {
  const angle = i * 2.399963;
  const radius = 175 + (i % 23) * 8;
  const y = (i % 19) * 4 - 36;
  const scale = 0.7 + (i % 7) * 0.24;
  const matrix = new Float64Array([
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, scale, 0,
    Math.cos(angle) * radius, y, Math.sin(angle) * radius, 1
  ]);
  matrices.push(Float32Array.from(matrix));
}
field.isVisible = true;
field.thinInstanceSetBuffer("matrix", Float32Array.from(matrices.flat()), 16);

const structuralMeshes: AbstractMesh[] = [];
const structuralBodies: RAPIER.RigidBody[] = [];
const structuralJoints: RAPIER.ImpulseJoint[] = [];
for (let i = 0; i < 3; i += 1) {
  const module = MeshBuilder.CreateBox(`structural-module-${i}`, { size: 7 }, scene);
  module.position.set(170 + i * 8, 32, 10);
  module.material = i === 1 ? stationMaterial : debrisMaterial;
  module.metadata = { entityId: `structural-module-${i}`, kind: "structure", name: `Structural Component ${i + 1}` };
  shadowGenerator.addShadowCaster(module);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(module.position.x, module.position.y, module.position.z)
      .setAdditionalMass(35)
  );
  world.createCollider(RAPIER.ColliderDesc.cuboid(3.5, 3.5, 3.5).setRestitution(0.12), body);
  structuralMeshes.push(module);
  structuralBodies.push(body);
  physicalBodies.push({ id: `structural-module-${i}`, kind: "structure", mass: 35, mesh: module, body });
}
for (let i = 0; i < 2; i += 1) {
  const joint = world.createImpulseJoint(
    RAPIER.JointData.fixed(
      { x: 4, y: 0, z: 0 },
      { w: 1, x: 0, y: 0, z: 0 },
      { x: -4, y: 0, z: 0 },
      { w: 1, x: 0, y: 0, z: 0 }
    ),
    structuralBodies[i],
    structuralBodies[i + 1],
    true
  );
  structuralJoints.push(joint);
}

const keys = new Set<string>();
window.addEventListener("keydown", (event) => keys.add(event.code));
window.addEventListener("keyup", (event) => keys.delete(event.code));

let selectedEntity: DominionEntityState | null = null;
let benchmark: BenchmarkResult | null = null;

function setSelection(mesh: AbstractMesh | null) {
  if (!mesh?.metadata?.entityId) {
    selectedEntity = null;
    selectionText.textContent = "Tap an object";
    return;
  }
  const metadata = mesh.metadata as { entityId: string; kind: DominionEntityState["kind"]; name: string };
  const physical = physicalBodies.find((entry) => entry.id === metadata.entityId);
  selectedEntity = {
    id: metadata.entityId,
    kind: metadata.kind,
    name: metadata.name,
    position: physical
      ? [physical.body.translation().x, physical.body.translation().y, physical.body.translation().z]
      : [mesh.position.x, mesh.position.y, mesh.position.z],
    velocity: physical
      ? [physical.body.linvel().x, physical.body.linvel().y, physical.body.linvel().z]
      : [0, 0, 0],
    mass: physical?.mass ?? (metadata.kind === "structure" ? 35 : 0),
    selectable: true,
    destroyed: false,
    integrity: 100
  };
  selectionText.textContent = `${selectedEntity.name}\n${selectedEntity.kind.toUpperCase()} · mass ${selectedEntity.mass.toFixed(1)} t\nIntegrity ${selectedEntity.integrity}%`;
}

scene.onPointerObservable.add((pointerInfo) => {
  if (pointerInfo.type !== PointerEventTypes.POINTERUP) return;
  const pick = scene.pick(pointerInfo.event.offsetX, pointerInfo.event.offsetY);
  setSelection(pick?.pickedMesh ?? null);
});

function fireProjectile() {
  const direction = camera.getDirection(Vector3.Forward());
  const projectile = MeshBuilder.CreateSphere("projectile", { diameter: 1.2, segments: 12 }, scene);
  projectile.position.copyFrom(camera.position).addInPlace(direction.scale(8));
  const projectileMaterial = new PBRMaterial(`projectilePbr-${Date.now()}`, scene);
  projectileMaterial.albedoColor = new Color3(1, 0.48, 0.12);
  projectileMaterial.emissiveColor = new Color3(0.8, 0.18, 0.02);
  projectile.material = projectileMaterial;
  projectile.metadata = { entityId: `projectile-${Date.now()}`, kind: "debris", name: "Projectile" };
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(projectile.position.x, projectile.position.y, projectile.position.z)
      .setAdditionalMass(8)
  );
  world.createCollider(RAPIER.ColliderDesc.ball(0.6).setRestitution(0.35).setFriction(0.25), body);
  body.setLinvel({ x: direction.x * 180, y: direction.y * 180, z: direction.z * 180 }, true);
  physicalBodies.push({ id: projectile.metadata.entityId, kind: "projectile", mass: 8, mesh: projectile, body });
  shadowGenerator.addShadowCaster(projectile);
}

function breakStructuralJoint() {
  if (!structuralJoints.length) {
    telemetryText.textContent = "All structural joints already broken";
    return;
  }
  const joint = structuralJoints.pop();
  if (joint) world.removeImpulseJoint(joint, true);
  telemetryText.textContent = "One fixed structural joint removed";
}

function explosion() {
  const origin = { x: 150, y: 18, z: 10 };
  for (const entry of physicalBodies) {
    if (entry.kind === "projectile") continue;
    const position = entry.body.translation();
    const dx = position.x - origin.x;
    const dy = position.y - origin.y;
    const dz = position.z - origin.z;
    const distance = Math.max(8, Math.hypot(dx, dy, dz));
    if (distance > 125) continue;
    const force = 2400 / Math.max(1, distance);
    entry.body.applyImpulse({
      x: dx / distance * force,
      y: dy / distance * force,
      z: dz / distance * force
    }, true);
  }
  breakStructuralJoint();
}

function resetScenario() {
  shipBody.setTranslation({ x: 0, y: 115, z: 0 }, true);
  shipBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  shipBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  for (let i = 0; i < 100; i += 1) {
    const entry = physicalBodies.find((item) => item.id === `debris-${i}`);
    if (!entry) continue;
    const angle = i * 2.399963;
    const height = 115 + ((i * 37) % 72);
    const distance = 30 + (i % 12) * 5;
    entry.body.setTranslation({ x: Math.cos(angle) * distance, y: height, z: Math.sin(angle) * distance }, true);
    entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  }
  selectedEntity = null;
  setSelection(null);
}

document.querySelector("#controls")?.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const action = target.dataset.action;
  if (action === "fire") fireProjectile();
  if (action === "break") breakStructuralJoint();
  if (action === "explosion") explosion();
  if (action === "reset") resetScenario();
  if (action === "benchmark") runBenchmark();
});

function updateShipControl(deltaSeconds: number) {
  const direction = new Vector3(
    (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0),
    (keys.has("KeyE") ? 1 : 0) - (keys.has("KeyQ") ? 1 : 0),
    (keys.has("KeyS") ? 1 : 0) - (keys.has("KeyW") ? 1 : 0)
  );
  if (direction.lengthSquared() > 0) {
    direction.normalize();
    const impulse = direction.scale(350 * deltaSeconds);
    shipBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
  }
}

function applyPlanetGravity(deltaSeconds: number) {
  for (const entry of physicalBodies) {
    if (entry.kind === "projectile") continue;
    const position = entry.body.translation();
    const dx = -position.x;
    const dy = -position.y;
    const dz = -position.z;
    const distance = Math.max(planetRadius + 2, Math.hypot(dx, dy, dz));
    if (distance > 430) continue;
    const gravity = Math.min(38, 5200 / (distance * distance));
    entry.body.applyImpulse({
      x: dx / distance * gravity * entry.mass * deltaSeconds,
      y: dy / distance * gravity * entry.mass * deltaSeconds,
      z: dz / distance * gravity * entry.mass * deltaSeconds
    }, true);
  }
}

let benchmarkRunning = false;
let benchmarkStart = 0;
let benchmarkFrames = 0;
let benchmarkFpsTotal = 0;
let benchmarkMinimumFps = Number.POSITIVE_INFINITY;
let benchmarkPhysicsTotal = 0;
let benchmarkPhysicsMaximum = 0;
let benchmarkMemoryMaximum = 0;
let benchmarkLast = performance.now();

function runBenchmark() {
  benchmarkRunning = true;
  benchmarkStart = performance.now();
  benchmarkFrames = 0;
  benchmarkFpsTotal = 0;
  benchmarkMinimumFps = Number.POSITIVE_INFINITY;
  benchmarkPhysicsTotal = 0;
  benchmarkPhysicsMaximum = 0;
  benchmarkMemoryMaximum = 0;
  benchmarkLast = performance.now();
  resetScenario();
  explosion();
  telemetryText.textContent = "Benchmark running: 10 seconds";
}

function finishBenchmark() {
  benchmarkRunning = false;
  const result: BenchmarkResult = {
    durationSeconds: 10,
    mode: renderMode,
    mobileViewport: innerWidth <= 700,
    pixelRatio: engine.getHardwareScalingLevel() === 1 ? devicePixelRatio : engine.getHardwareScalingLevel(),
    averageFps: benchmarkFrames ? benchmarkFpsTotal / benchmarkFrames : 0,
    minimumFps: benchmarkMinimumFps === Number.POSITIVE_INFINITY ? 0 : benchmarkMinimumFps,
    averagePhysicsMs: benchmarkFrames ? benchmarkPhysicsTotal / benchmarkFrames : 0,
    maximumPhysicsMs: benchmarkPhysicsMaximum,
    sampledFrames: benchmarkFrames,
    physicalObjects: 101,
    instancedFieldObjects: 600,
    peakMemoryMb: benchmarkMemoryMaximum || null
  };
  benchmark = result;
  telemetryText.textContent =
    `Benchmark complete\n` +
    `FPS avg ${result.averageFps.toFixed(1)} / min ${result.minimumFps.toFixed(1)}\n` +
    `Physics avg ${result.averagePhysicsMs.toFixed(3)} ms / max ${result.maximumPhysicsMs.toFixed(3)} ms\n` +
    `Mode ${renderMode} · viewport ${innerWidth}x${innerHeight}`;
  const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `dominion-benchmark-${renderMode}-${innerWidth}x${innerHeight}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

engineInfo.textContent =
  `${renderMode.toUpperCase()} · Rapier 0.21.0 · 100 physical debris · 600 instanced asteroids`;

engine.runRenderLoop(() => {
  const now = performance.now();
  const deltaSeconds = Math.min(0.033, (now - benchmarkLast) / 1000);
  benchmarkLast = now;

  updateShipControl(deltaSeconds);
  applyPlanetGravity(deltaSeconds);

  const physicsStart = performance.now();
  world.timestep = deltaSeconds;
  world.step();
  const physicsMs = performance.now() - physicsStart;

  for (const entry of physicalBodies) {
    const position = entry.body.translation();
    const rotation = entry.body.rotation();
    entry.mesh.position.set(position.x, position.y, position.z);
    entry.mesh.rotationQuaternion = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  }

  const shipPosition = shipBody.translation();
  const shipVelocity = shipBody.linvel();
  telemetryText.textContent =
    `FPS ${engine.getFps().toFixed(1)} · physics ${physicsMs.toFixed(3)} ms\n` +
    `Ship pos ${shipPosition.x.toFixed(1)}, ${shipPosition.y.toFixed(1)}, ${shipPosition.z.toFixed(1)}\n` +
    `Ship velocity ${shipVelocity.x.toFixed(1)}, ${shipVelocity.y.toFixed(1)}, ${shipVelocity.z.toFixed(1)} m/s\n` +
    `Fixed joints ${structuralJoints.length} · physical bodies ${physicalBodies.length}`;

  if (benchmarkRunning) {
    const fps = engine.getFps();
    benchmarkFrames += 1;
    benchmarkFpsTotal += fps;
    benchmarkMinimumFps = Math.min(benchmarkMinimumFps, fps);
    benchmarkPhysicsTotal += physicsMs;
    benchmarkPhysicsMaximum = Math.max(benchmarkPhysicsMaximum, physicsMs);
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    if (memory) benchmarkMemoryMaximum = Math.max(benchmarkMemoryMaximum, memory.usedJSHeapSize / 1048576);
    if (now - benchmarkStart >= 10000) finishBenchmark();
  }

  const worldState: DominionWorldState = {
    seed: "DOMINION-FOUNDATION",
    elapsed: now / 1000,
    entities: physicalBodies.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      name: entry.mesh.name,
      position: [entry.body.translation().x, entry.body.translation().y, entry.body.translation().z],
      velocity: [entry.body.linvel().x, entry.body.linvel().y, entry.body.linvel().z],
      mass: entry.mass,
      selectable: true,
      destroyed: false,
      integrity: 100
    }))
  };
  (window as Window & { dominionWorldState?: DominionWorldState }).dominionWorldState = worldState;

  scene.render();
});

window.addEventListener("resize", () => engine.resize());
