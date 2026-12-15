export type EntityKind = "planet" | "spacecraft" | "structure" | "debris" | "projectile";

export interface DominionEntityState {
  id: string;
  kind: EntityKind;
  name: string;
  position: readonly [number, number, number];
  velocity: readonly [number, number, number];
  mass: number;
  selectable: boolean;
  destroyed: boolean;
  integrity: number;
}

export interface DominionWorldState {
  seed: string;
  elapsed: number;
  entities: DominionEntityState[];
}
