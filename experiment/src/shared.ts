export type EntityKind =
  | "planet"
  | "spacecraft"
  | "station"
  | "structure"
  | "asteroid"
  | "projectile"
  | "debris";

export type VectorTuple = readonly [number, number, number];
export type QuaternionTuple = readonly [number, number, number, number];

export interface DominionEntityState {
  id: string;
  kind: EntityKind;
  name: string;
  position: VectorTuple;
  velocity: VectorTuple;
  mass: number;
  selectable: boolean;
  destroyed: boolean;
  detached: boolean;
  integrity: number;
  maxIntegrity: number;
  shield: number;
  maxShield: number;
  power: number;
}

export interface DominionWorldState {
  seed: string;
  elapsed: number;
  paused: boolean;
  entities: DominionEntityState[];
}
