# Stage 1.5 Foundation

## Preserved baseline

- `index.html` remains the original V17 application.
- `public/v17/index.html` is a deployed copy of that baseline.
- Git tag `v17-baseline-before-babylon` records the repository baseline.
- Save keys and V17 source remain unchanged.

## Development

- Vite 8.4.4 with TypeScript 7.0.2.
- Babylon.js 9.40.0 for rendering.
- Rapier 0.21.0 compat for physics.
- Vercel static deployment configuration is in `vercel.json`.
- Legacy V17 and the Dominion experiment are separate build targets.

## Unified entity boundary

`experiment/src/shared.ts` defines a renderer-independent `DominionEntityState` and
`DominionWorldState`. The experiment currently exposes live state at
`window.dominionWorldState`; a future application shell can render or persist this
state without Babylon.js owning the simulation model.

## Evaluation scenario

The experiment contains:

- a 80-unit-radius planet with a fixed Rapier collider;
- a dynamic 180-mass spacecraft;
- a fixed orbital ring collider;
- 100 dynamic debris rigid bodies;
- 600 instanced asteroid meshes;
- two fixed structural joints;
- projectile, collision, impulse, and joint-break controls;
- a 10-second benchmark that downloads JSON.

## Render backend behavior

The experiment detects `navigator.gpu`, attempts Babylon WebGPU, and falls back to
Babylon WebGL2 if adapter creation fails. WebGPU and WebGL availability is reported
through the top status line.

## Headless benchmark

The initial environment run was WebGL2 on a software/virtualized renderer. These
numbers are not a device benchmark and are not representative of iPad Safari.

| Metric | Result |
| --- | --- |
| Viewport | 1920x1080 |
| Mobile viewport | No |
| Average FPS | 0.52 |
| Minimum FPS | 0.48 |
| Average physics | 1.45 ms |
| Maximum physics | 7.60 ms |
| Physical objects | 101 |
| Instanced field objects | 600 |
| Peak measured JS heap | 56.15 MB |

The 0.5 FPS result was dominated by browser automation/headless readback and GPU
stall behavior, not a hardware-validated rendering performance estimate.

## Migration risks

- V17 remains a 427 KB monolith and has no modular save/physics boundary.
- Babylon rendering must remain an adapter over shared entity state, not a second
  universe implementation.
- Rapier unit and scale choices must be formalized before replacing planet scale
  behavior.
- The prototype uses fixed-timestep physics and custom planet gravity; orbital
  dynamics should replace this only after documented force equations.
- Mobile Safari support has not been demonstrated on a physical iPad.
- The current joint-break behavior is a fixed-joint removal, not a stress-based
  structural fracture model.
