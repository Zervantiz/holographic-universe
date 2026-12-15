import RAPIER from "@dimforge/rapier3d-compat";
import type { DominionEntityState, EntityKind, QuaternionTuple, VectorTuple } from "./shared";

export const FIXED_STEP = 1 / 60;
export const PLANET_RADIUS = 48;

export interface PhysicsEntity {
  id: string;
  kind: EntityKind;
  name: string;
  body: RAPIER.RigidBody | null;
  mass: number;
  radius: number;
  integrity: number;
  maxIntegrity: number;
  shield: number;
  maxShield: number;
  power: number;
  detached: boolean;
  colliders: RAPIER.Collider[];
  jointIds: string[];
  materialKey: string;
  removable: boolean;
}

export interface PhysicsMetrics {
  lastStepMs: number;
  meanStepMs: number;
  maxStepMs: number;
  steps: number;
  droppedSeconds: number;
  activeBodies: number;
}

export interface FlightInput {
  thrust: VectorTuple;
  rotation: VectorTuple;
  boost: boolean;
}

export interface ConstructOptions {
  id: string;
  name: string;
  position: VectorTuple;
  rotation?: QuaternionTuple;
  component: "strut" | "panel" | "hub";
  connectTo?: string;
}

function rotateByQuaternion(vector: RAPIER.Vector3, rotation: RAPIER.Quaternion) {
  const tx = 2 * (rotation.y * vector.z - rotation.z * vector.y);
  const ty = 2 * (rotation.z * vector.x - rotation.x * vector.z);
  const tz = 2 * (rotation.x * vector.y - rotation.y * vector.x);
  return {
    x: vector.x + rotation.w * tx + rotation.y * tz - rotation.z * ty,
    y: vector.y + rotation.w * ty + rotation.z * tx - rotation.x * tz,
    z: vector.z + rotation.w * tz + rotation.x * ty - rotation.y * tx
  };
}

export class DominionSimulation {
  readonly world: RAPIER.World;
  readonly entities = new Map<string, PhysicsEntity>();
  readonly eventQueue: RAPIER.EventQueue;
  readonly metrics: PhysicsMetrics = {
    lastStepMs: 0,
    meanStepMs: 0,
    maxStepMs: 0,
    steps: 0,
    droppedSeconds: 0,
    activeBodies: 0
  };
  readonly ship: PhysicsEntity;
  readonly planet: PhysicsEntity;
  readonly moon: PhysicsEntity;
  readonly station: PhysicsEntity;
  readonly stationModuleIds: string[] = [];
  readonly baseEntityIds: string[] = [];
  elapsed = 0;
  paused = false;
  hull = 100;
  readonly maxHull = 100;
  shield = 100;
  readonly maxShield = 100;
  power = 100;

  private accumulator = 0;
  private debrisCounter = 0;
  private projectileCounter = 0;
  private readonly input: FlightInput = { thrust: [0, 0, 0], rotation: [0, 0, 0], boost: false };
  private readonly colliderOwners = new Map<number, string>();
  private readonly joints = new Map<string, RAPIER.ImpulseJoint>();
  private readonly baseEntities: PhysicsEntity[] = [];

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.world.numSolverIterations = 6;
    this.eventQueue = new RAPIER.EventQueue(true);

    this.planet = this.createEntity({
      id: "planet-elysium", kind: "planet", name: "Elysium",
      position: [0, 0, 0], mass: 0, radius: PLANET_RADIUS,
      integrity: 100, maxIntegrity: 100, shield: 0, maxShield: 0, power: 0,
      materialKey: "planet", removable: false, fixed: true
    });
    this.addCollider(this.planet, RAPIER.ColliderDesc.ball(PLANET_RADIUS).setRestitution(0.35).setFriction(0.7));

    this.moon = this.createEntity({
      id: "moon-nyx", kind: "planet", name: "Nyx",
      position: [-310, 142, -400], mass: 0, radius: 15,
      integrity: 100, maxIntegrity: 100, shield: 0, maxShield: 0, power: 0,
      materialKey: "moon", removable: false, fixed: true
    });
    this.addCollider(this.moon, RAPIER.ColliderDesc.ball(15).setRestitution(0.3).setFriction(0.65));

    this.station = this.createEntity({
      id: "orbital-station", kind: "station", name: "Asterion Orbital",
      position: [130, 0, 0], mass: 0, radius: 15,
      integrity: 100, maxIntegrity: 100, shield: 80, maxShield: 80, power: 72,
      materialKey: "station", removable: false, fixed: true
    });
    this.ship = this.createEntity({
      id: "spacecraft-pathfinder", kind: "spacecraft", name: "Pathfinder",
      position: [0, 2, 91], mass: 72, radius: 5.2,
      integrity: 100, maxIntegrity: 100, shield: 100, maxShield: 100, power: 100,
      materialKey: "ship", removable: false,
      linearDamping: 0.002, angularDamping: 0.08, ccd: true
    });
    this.ship.body!.setLinvel({ x: 15.7, y: 0, z: 0 }, true);
    this.addCollider(
      this.ship,
      RAPIER.ColliderDesc.cuboid(2.2, 1.15, 5.2)
        .setRestitution(0.18)
        .setFriction(0.6)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
    );

    const moduleNames = ["Reactor Truss", "Habitat Hub", "Docking Arm"];
    const modules: PhysicsEntity[] = [];
    for (let index = 0; index < moduleNames.length; index += 1) {
      const entity = this.createEntity({
        id: `station-module-${index + 1}`,
        kind: "structure",
        name: moduleNames[index],
        position: [130, index * 5.5, 17 - index * 2.5],
        mass: index === 1 ? 64 : 34,
        radius: 3.2,
        integrity: 100,
        maxIntegrity: 100,
        shield: index === 1 ? 30 : 0,
        maxShield: index === 1 ? 30 : 0,
        power: index === 0 ? 50 : 0,
        materialKey: index === 1 ? "station" : "structure",
        removable: false,
        linearDamping: 0.001,
        angularDamping: 0.03
      });
      this.addCollider(
        entity,
        RAPIER.ColliderDesc.cuboid(3.2, 2.8, 2.4)
          .setRestitution(0.16)
          .setFriction(0.7)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      );
      modules.push(entity);
      this.stationModuleIds.push(entity.id);
    }

    this.connect(this.station.id, modules[0].id, [0, 0, 13.8], [0, 0, -3.2]);
    for (let index = 0; index < modules.length - 1; index += 1) {
      const a = modules[index].body!.translation();
      const b = modules[index + 1].body!.translation();
      const halfDelta: VectorTuple = [(b.x - a.x) / 2, (b.y - a.y) / 2, (b.z - a.z) / 2];
      this.connect(modules[index].id, modules[index + 1].id, halfDelta, [-halfDelta[0], -halfDelta[1], -halfDelta[2]]);
    }

    for (const entity of [this.ship, ...modules]) this.setCircularOrbitVelocity(entity);
    this.baseEntities.push(this.planet, this.moon, this.station, this.ship, ...modules);
    this.baseEntityIds.push(...this.baseEntities.map((entity) => entity.id));
    this.metrics.activeBodies = this.world.bodies.len();
  }

  static async create(): Promise<DominionSimulation> {
    await RAPIER.init();
    return new DominionSimulation();
  }

  private createEntity(options: {
    id: string;
    kind: EntityKind;
    name: string;
    position: VectorTuple;
    rotation?: QuaternionTuple;
    mass: number;
    radius: number;
    integrity: number;
    maxIntegrity: number;
    shield: number;
    maxShield: number;
    power: number;
    materialKey: string;
    removable: boolean;
    fixed?: boolean;
    linearDamping?: number;
    angularDamping?: number;
    ccd?: boolean;
  }): PhysicsEntity {
    const { fixed, linearDamping, angularDamping, ccd } = options;
    const rotation = options.rotation ?? [0, 0, 0, 1];
    const desc = fixed
      ? RAPIER.RigidBodyDesc.fixed().setTranslation(...options.position)
      : RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(...options.position)
          .setRotation({ x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] })
          .setLinearDamping(linearDamping ?? 0.03)
          .setAngularDamping(angularDamping ?? 0.15)
          .setAdditionalMass(options.mass)
          .setCcdEnabled(Boolean(ccd));
    const entity: PhysicsEntity = {
      ...options,
      body: this.world.createRigidBody(desc),
      detached: false,
      colliders: [],
      jointIds: []
    };
    this.entities.set(entity.id, entity);
    return entity;
  }

  private addCollider(entity: PhysicsEntity, description: RAPIER.ColliderDesc) {
    if (!entity.body) throw new Error(`Entity ${entity.id} must have a body`);
    description.setDensity(0);
    const collider = this.world.createCollider(description, entity.body);
    entity.body.recomputeMassPropertiesFromColliders();
    entity.colliders.push(collider);
    this.colliderOwners.set(collider.handle, entity.id);
  }

  setFlightInput(input: FlightInput) {
    this.input.thrust = input.thrust;
    this.input.rotation = input.rotation;
    this.input.boost = input.boost;
  }

  configureDebris(count: number) {
    for (const entity of [...this.entities.values()]) {
      if (entity.kind === "debris") this.removeEntity(entity.id);
    }
    this.debrisCounter = 0;
    for (let index = 0; index < Math.max(0, Math.min(100, Math.floor(count))); index += 1) {
      this.createDebris(index);
    }
    this.updateActiveBodies();
  }

  configureBenchmarkStage(stage: "empty" | "planet" | "ship" | "station" | "debris10" | "debris50" | "debris100") {
    const debrisCount = stage === "debris10" ? 10 : stage === "debris50" ? 50 : stage === "debris100" ? 100 : 0;
    this.configureDebris(debrisCount);
    for (const entity of this.entities.values()) {
      if (!entity.body) continue;
      if (entity.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
        const active =
          stage !== "empty" &&
          (entity.id === this.planet.id ||
            (stage.startsWith("debris") && (entity.id === this.moon.id || entity.id === this.station.id)));
        entity.body.setEnabled(active);
        continue;
      }
      const active =
        (stage === "ship" || stage === "station" || stage.startsWith("debris")) &&
        (entity.kind === "spacecraft" ||
          ((stage === "station" || stage.startsWith("debris")) && entity.id.startsWith("station-module-")) ||
          (stage.startsWith("debris") && entity.kind === "debris"));
      entity.body.setEnabled(active);
    }
    this.updateActiveBodies();
  }

  private setCircularOrbitVelocity(entity: PhysicsEntity) {
    if (!entity.body) return;
    const position = entity.body.translation();
    const radius = Math.max(PLANET_RADIUS + entity.radius, Math.hypot(position.x, position.y, position.z));
    const speed = Math.sqrt(9.8 * PLANET_RADIUS ** 2 / radius);
    const tangentLength = Math.hypot(position.x, position.z) || 1;
    entity.body.setLinvel({
      x: -position.z / tangentLength * speed,
      y: 0,
      z: position.x / tangentLength * speed
    }, true);
  }

  private updateActiveBodies() {
    this.metrics.activeBodies = [...this.entities.values()]
      .filter((entity) => entity.body?.isEnabled())
      .length;
  }

  private createDebris(index: number): PhysicsEntity {
    const serial = ++this.debrisCounter;
    const angle = index * 2.399963;
    const orbitRadius = 180 + (index % 8) * 6;
    const mass = 2 + (index % 5) * 0.6;
    const position: VectorTuple = [Math.cos(angle) * orbitRadius, (index % 5) * 2.3 - 4.6, Math.sin(angle) * orbitRadius];
    const speed = Math.sqrt(9.8 * PLANET_RADIUS ** 2 / orbitRadius);
    const entity = this.createEntity({
      id: `debris-${serial}`,
      kind: "debris",
      name: `Rock ${serial.toString().padStart(2, "0")}`,
      position,
      mass,
      radius: 1.1 + (index % 4) * 0.25,
      integrity: 35,
      maxIntegrity: 35,
      shield: 0,
      maxShield: 0,
      power: 0,
      materialKey: "debris",
      removable: true,
      linearDamping: 0.001,
      angularDamping: 0.03
    });
    const body = entity.body!;
    body.setLinvel({ x: -Math.sin(angle) * speed, y: 0, z: Math.cos(angle) * speed }, true);
    this.addCollider(
      entity,
      RAPIER.ColliderDesc.ball(entity.radius)
        .setRestitution(0.55)
        .setFriction(0.7)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
    );
    return entity;
  }

  construct(options: ConstructOptions): PhysicsEntity {
    const dimensions = {
      strut: { half: [5, 0.65, 0.65] as VectorTuple, mass: 18 },
      panel: { half: [4, 0.3, 3.5] as VectorTuple, mass: 12 },
      hub: { half: [2.4, 2.4, 2.4] as VectorTuple, mass: 28 }
    }[options.component];
    const entity = this.createEntity({
      id: options.id,
      kind: "structure",
      name: options.name,
      position: options.position,
      rotation: options.rotation,
      mass: dimensions.mass,
      radius: Math.max(...dimensions.half),
      integrity: 100,
      maxIntegrity: 100,
      shield: 0,
      maxShield: 0,
      power: options.component === "hub" ? 15 : 0,
      materialKey: options.component,
      removable: true
    });
    this.addCollider(
      entity,
      RAPIER.ColliderDesc.cuboid(...dimensions.half)
        .setRestitution(0.2)
        .setFriction(0.7)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
    );
    if (options.connectTo) {
      const parent = this.entities.get(options.connectTo);
      if (parent?.body && entity.body) {
        entity.body.setLinvel(parent.body.linvel(), true);
        entity.body.setAngvel(parent.body.angvel(), true);
        const p = parent.body.translation();
        const c = entity.body.translation();
        const rotation = parent.body.rotation();
        const localOffset = rotateByQuaternion(
          new RAPIER.Vector3(c.x - p.x, c.y - p.y, c.z - p.z),
          { x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w }
        );
        this.connect(parent.id, entity.id, [localOffset.x, localOffset.y, localOffset.z], [0, 0, 0]);
      }
    }
    return entity;
  }

  connect(aId: string, bId: string, anchorA: VectorTuple, anchorB: VectorTuple): string {
    const a = this.entities.get(aId);
    const b = this.entities.get(bId);
    if (!a?.body || !b?.body) throw new Error("Structural joints require two live rigid bodies");
    const id = `joint-${aId}-${bId}`;
    const joint = this.world.createImpulseJoint(
      RAPIER.JointData.fixed(
        { x: anchorA[0], y: anchorA[1], z: anchorA[2] },
        { w: 1, x: 0, y: 0, z: 0 },
        { x: anchorB[0], y: anchorB[1], z: anchorB[2] },
        { w: 1, x: 0, y: 0, z: 0 }
      ),
      a.body,
      b.body,
      true
    );
    this.joints.set(id, joint);
    a.jointIds.push(id);
    b.jointIds.push(id);
    return id;
  }

  breakJoint(id: string) {
    const joint = this.joints.get(id);
    if (!joint) return false;
    this.world.removeImpulseJoint(joint, true);
    this.joints.delete(id);
    for (const entity of this.entities.values()) {
      entity.jointIds = entity.jointIds.filter((jointId) => jointId !== id);
      if (entity.kind === "structure" && entity.removable && entity.jointIds.length === 0) {
        entity.detached = true;
      }
    }
    return true;
  }

  get jointCount() {
    return this.joints.size;
  }

  get brokenJoints() {
    return [...this.joints.keys()];
  }

  removeEntity(id: string) {
    const entity = this.entities.get(id);
    if (!entity?.removable) return;
    for (const jointId of [...entity.jointIds]) this.breakJoint(jointId);
    if (entity.body) this.world.removeRigidBody(entity.body);
    for (const collider of entity.colliders) this.colliderOwners.delete(collider.handle);
    this.entities.delete(id);
    this.updateActiveBodies();
    this.updateActiveBodies();
  }

  launchProjectile(origin: VectorTuple, direction: VectorTuple) {
    const id = `projectile-${++this.projectileCounter}`;
    const projectile = this.createEntity({
      id,
      kind: "projectile",
      name: `Kinetic Round ${this.projectileCounter}`,
      position: [
        origin[0] + direction[0] * 6,
        origin[1] + direction[1] * 6,
        origin[2] + direction[2] * 6
      ],
      mass: 6,
      radius: 0.5,
      integrity: 1,
      maxIntegrity: 1,
      shield: 0,
      maxShield: 0,
      power: 0,
      materialKey: "projectile",
      removable: true,
      ccd: true,
      linearDamping: 0,
      angularDamping: 0
    });
    this.addCollider(
      projectile,
      RAPIER.ColliderDesc.ball(0.5)
        .setRestitution(0.35)
        .setFriction(0.2)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
    );
    projectile.body!.setLinvel({
      x: direction[0] * 165,
      y: direction[1] * 165,
      z: direction[2] * 165
    }, true);
    return id;
  }

  fireAtTarget(targetId: string) {
    const target = this.entities.get(targetId);
    if (!target?.body || !this.ship.body) throw new Error("Target is not a physical object");
    const shipPosition = this.ship.body.translation();
    const targetPosition = target.body.translation();
    const dx = targetPosition.x - shipPosition.x;
    const dy = targetPosition.y - shipPosition.y;
    const dz = targetPosition.z - shipPosition.z;
    const length = Math.hypot(dx, dy, dz) || 1;
    return this.launchProjectile(
      [shipPosition.x, shipPosition.y, shipPosition.z],
      [dx / length, dy / length, dz / length]
    );
  }

  explode(position: VectorTuple, radius = 30, impulse = 2400) {
    for (const entity of this.entities.values()) {
      if (!entity.body || entity.kind === "planet" || entity.kind === "projectile") continue;
      const p = entity.body.translation();
      const dx = p.x - position[0];
      const dy = p.y - position[1];
      const dz = p.z - position[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance > radius || distance < 0.001) continue;
      const strength = impulse * (1 - distance / radius);
      entity.body.applyImpulse({ x: dx / distance * strength, y: dy / distance * strength, z: dz / distance * strength }, true);
    }
  }

  applyDamage(id: string, damage: number) {
    const entity = this.entities.get(id);
    if (!entity || entity.kind === "planet" || entity.kind === "projectile") return;
    let remaining = damage;
    const absorbed = Math.min(entity.shield, remaining);
    entity.shield -= absorbed;
    remaining -= absorbed;
    entity.integrity = Math.max(0, entity.integrity - remaining);
    if (entity.integrity <= 0) this.detach(id);
  }

  detach(id: string) {
    const entity = this.entities.get(id);
    if (!entity?.body || entity.detached || entity.kind === "planet") return;
    for (const jointId of [...entity.jointIds]) this.breakJoint(jointId);
    entity.detached = true;
    entity.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    entity.body.wakeUp();
  }

  private handleCollision(handleA: number, handleB: number) {
    const a = this.entities.get(this.colliderOwners.get(handleA) ?? "");
    const b = this.entities.get(this.colliderOwners.get(handleB) ?? "");
    if (!a || !b) return;
    const projectile = a.kind === "projectile" ? a : b.kind === "projectile" ? b : null;
    if (projectile) {
      const target = projectile === a ? b : a;
      if (target.kind !== "planet") {
        const velocity = projectile.body?.linvel();
        const speed = velocity ? Math.hypot(velocity.x, velocity.y, velocity.z) : 0;
        this.applyDamage(target.id, Math.max(12, Math.min(46, speed * 0.22)));
        if (target.body && velocity) {
          target.body.applyImpulse({
            x: velocity.x * projectile.mass * 0.18,
            y: velocity.y * projectile.mass * 0.18,
            z: velocity.z * projectile.mass * 0.18
          }, true);
        }
      }
      this.removeEntity(projectile.id);
      return;
    }
    const ship = a.kind === "spacecraft" ? a : b.kind === "spacecraft" ? b : null;
    const other = ship === a ? b : a;
    if (!ship || other.kind === "planet" || !ship.body || !other.body) return;
    const v1 = ship.body.linvel();
    const v2 = other.body.linvel();
    const speed = Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);
    if (speed > 4) {
      this.hull = Math.max(0, this.hull - Math.min(35, speed * 0.45));
      this.applyDamage(other.id, speed * 0.55);
    }
  }

  setPaused(value: boolean) {
    this.paused = value;
    if (value) this.accumulator = 0;
  }

  resetFlight() {
    const body = this.ship.body!;
    body.setEnabled(true);
    body.setTranslation({ x: 0, y: 2, z: 91 }, true);
    body.setRotation({ x: 0, y: 1, z: 0, w: 0 }, true);
    this.setCircularOrbitVelocity(this.ship);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.hull = this.maxHull;
    this.shield = this.maxShield;
    this.power = 100;
  }

  resetBase() {
    for (const id of [...this.entities.keys()]) {
      if (!this.baseEntityIds.includes(id)) this.removeEntity(id);
    }
    for (const entity of this.baseEntities) entity.body?.setEnabled(true);
    this.stationModuleIds.forEach((id, index) => {
      const entity = this.entities.get(id);
      if (!entity?.body) return;
      entity.body.setEnabled(true);
      entity.body.setTranslation({ x: 130, y: index * 5.5, z: 17 - index * 2.5 }, true);
      entity.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      this.setCircularOrbitVelocity(entity);
      entity.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      entity.integrity = entity.maxIntegrity;
      entity.detached = false;
    });
    for (const entity of this.baseEntities) entity.jointIds = [];
    for (const id of [...this.joints.keys()]) this.breakJoint(id);
    const modules = this.stationModuleIds.map((id) => this.entities.get(id)!);
    this.connect(this.station.id, modules[0].id, [0, 0, 13.8], [0, 0, -3.2]);
    for (let index = 0; index < modules.length - 1; index += 1) {
      const a = modules[index].body!.translation();
      const b = modules[index + 1].body!.translation();
      const halfDelta: VectorTuple = [(b.x - a.x) / 2, (b.y - a.y) / 2, (b.z - a.z) / 2];
      this.connect(modules[index].id, modules[index + 1].id, halfDelta, [-halfDelta[0], -halfDelta[1], -halfDelta[2]]);
    }
    this.resetFlight();
    this.elapsed = 0;
    this.setPaused(false);
    this.updateActiveBodies();
  }

  snapshots(): DominionEntityState[] {
    return [...this.entities.values()].map((entity) => {
      const position = entity.body?.translation();
      const velocity = entity.body?.linvel();
      return {
        id: entity.id,
        kind: entity.kind,
        name: entity.name,
        position: position ? [position.x, position.y, position.z] : [0, 0, 0],
        velocity: velocity ? [velocity.x, velocity.y, velocity.z] : [0, 0, 0],
        mass: entity.body ? entity.body.mass() : entity.mass,
        selectable: true,
        destroyed: entity.integrity <= 0,
        detached: entity.detached,
        integrity: entity.integrity,
        maxIntegrity: entity.maxIntegrity,
        shield: entity.shield,
        maxShield: entity.maxShield,
        power: entity.power
      };
    });
  }

  step(realDeltaSeconds: number) {
    if (this.paused) return 0;
    this.accumulator = Math.min(this.accumulator + Math.min(realDeltaSeconds, 0.1), FIXED_STEP * 5);
    let count = 0;
    let stepMs = 0;
    while (this.accumulator >= FIXED_STEP && count < 5) {
      for (const entity of this.entities.values()) {
        const body = entity.body;
        if (!body?.isEnabled() || body.bodyType() !== RAPIER.RigidBodyType.Dynamic) continue;
        body.resetForces(true);
        body.resetTorques(true);
      }
      this.applyFlightControl(FIXED_STEP);
      this.applyGravity();
      this.world.timestep = FIXED_STEP;
      const start = performance.now();
      this.world.step(this.eventQueue);
      stepMs += performance.now() - start;
      this.eventQueue.drainCollisionEvents((a, b, started) => {
        if (started) this.handleCollision(a, b);
      });
      this.accumulator -= FIXED_STEP;
      this.elapsed += FIXED_STEP;
      count += 1;
    }
    if (this.accumulator >= FIXED_STEP) {
      this.metrics.droppedSeconds += this.accumulator;
      this.accumulator = 0;
    }
    if (count) {
      this.metrics.lastStepMs = stepMs / count;
      this.metrics.steps += count;
      this.metrics.meanStepMs += (this.metrics.lastStepMs - this.metrics.meanStepMs) / this.metrics.steps;
      this.metrics.maxStepMs = Math.max(this.metrics.maxStepMs, this.metrics.lastStepMs);
      this.updateActiveBodies();
      this.power = Math.min(100, this.power + 1.5 * FIXED_STEP);
      if (this.shield < this.maxShield && this.power > 5) {
        this.shield = Math.min(this.maxShield, this.shield + 2.5 * FIXED_STEP);
        this.power -= 0.45 * FIXED_STEP;
      }
    }
    return count * FIXED_STEP;
  }

  private applyFlightControl(dt: number) {
    const body = this.ship.body!;
    if (!body.isEnabled()) return;
    const [tx, ty, tz] = this.input.thrust;
    if (tx || ty || tz) {
      const local = new RAPIER.Vector3(tx, ty, tz);
      const thrust = rotateByQuaternion(local, body.rotation());
      const strength = (this.input.boost ? 64 : 34) * body.mass();
      body.addForce({ x: thrust.x * strength, y: thrust.y * strength, z: thrust.z * strength }, true);
      this.power = Math.max(0, this.power - Math.hypot(tx, ty, tz) * (this.input.boost ? 1.5 : 0.5) * dt);
    }
    const [pitch, yaw, roll] = this.input.rotation;
    if (pitch || yaw || roll) {
      const torque = rotateByQuaternion(new RAPIER.Vector3(pitch * 1900, yaw * 1900, roll * 1500), body.rotation());
      body.addTorque(torque, true);
      this.power = Math.max(0, this.power - (Math.abs(pitch) + Math.abs(yaw) + Math.abs(roll)) * 0.16 * dt);
    }
  }

  private applyGravity() {
    for (const entity of this.entities.values()) {
      const body = entity.body;
      if (!body || !body.isEnabled() || entity.kind === "planet" || entity.kind === "projectile") continue;
      const position = body.translation();
      const distance = Math.hypot(position.x, position.y, position.z);
      const surfaceDistance = Math.max(PLANET_RADIUS + entity.radius, distance);
      if (surfaceDistance > 520 || distance < 0.001) continue;
      const acceleration = Math.min(9.8, 9.8 * (PLANET_RADIUS / surfaceDistance) ** 2);
      body.addForce({
        x: -position.x / distance * acceleration * body.mass(),
        y: -position.y / distance * acceleration * body.mass(),
        z: -position.z / distance * acceleration * body.mass()
      }, true);
    }
  }

  dispose() {
    this.eventQueue.free();
    this.world.free();
    this.entities.clear();
    this.joints.clear();
    this.colliderOwners.clear();
  }
}
