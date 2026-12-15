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

## Stage 2 playable prototype

The root V17 app and `/v17/index.html` remain unchanged. The Dominion app is served
from `experiment/` and shares renderer-independent entity/world types from
`experiment/src/shared.ts`; Rapier owns simulation state and Babylon mirrors it.

The playable system currently has a radius-48 planet, a 72-mass spacecraft, a
jointed orbital installation, a moon, 10 dynamic debris bodies, 680 instanced
stars, and a 340-instance asteroid belt. Benchmark scenarios can activate up to
100 separate Rapier debris bodies. The simulation uses a 60 Hz fixed step,
gravity, inherited momentum for newly built parts, projectile collision/damage,
breakable fixed joints, physical detachment, and impulse forces.

The holographic UI includes flight telemetry, contacts/radar, target inspection,
camera modes, desktop keyboard controls, mobile-sized virtual sticks, construction
preview/place/remove, pause/recovery, and controlled benchmark panels. New
construction is attached to the spacecraft and inherits its rotation and velocity.

WebGPU is adapter-preflighted and loaded only when an adapter exists. Otherwise
Babylon WebGL2 starts without attempting a known-unavailable WebGPU engine.

## Render backend behavior

The experiment detects `navigator.gpu`, attempts Babylon WebGPU, and falls back to
Babylon WebGL2 if adapter creation fails. WebGPU and WebGL availability is reported
through the top status line.

## Stage 1.5 initial benchmark (historical)

This initial run predates the Stage 2 application and is retained as a baseline.
It used WebGL2 on a software/virtualized renderer and is not representative of
desktop hardware or iPad Safari.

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

The approximately 0.5 FPS result was not a hardware-validated rendering estimate.

## Stage 2 controlled measurements

Measured in the Playwright browser with WebGL2, visible page, 8-second runs,
headless/virtualized rendering. FPS uses animation-frame intervals; the old sparse
`engine.getFps()` sampling was removed. Results are noisy and several scenes had
fewer than 60 samples.

| Scene | Viewport | Samples | Average FPS | p95 frame time | Average physics |
| --- | ---: | ---: | ---: | ---: | ---: |
| Empty | 1280x800 | 124 | 15.44 | 139.9 ms | 0.03 ms |
| Planet | 1280x800 | 18 | 2.89 | 838.5 ms | 0.02 ms |
| Planet + spacecraft | 1280x800 | 9 | 2.53 | 836.6 ms | 0.03 ms |
| Planet + spacecraft + station | 1280x800 | 21 | 2.51 | 790.0 ms | 0.13 ms |
| Full scene + 10 debris | 1280x800 | 20 | 2.93 | 893.9 ms | 0.19 ms |
| Full scene + 50 debris | 1280x800 | 10 | 2.28 | 888.8 ms | 0.37 ms |
| Full scene + 100 debris | 1280x800 | 41 | 5.02 | 461.6 ms | 0.37 ms |
| Full scene + 10 debris | 390x844 | 144 | 17.81 | 116.1 ms | 0.18 ms |

With shadows disabled, the planet-only repeat was still 2.89 FPS, so shadows alone
do not explain the headless slowdown. Physics remained below 1.62 ms maximum in
the desktop cases (4.0 ms on the mobile-sized viewport); rendering/automation
throttling dominates these observations. The results do **not** meet the 30 FPS
target and are not proof of actual device performance. No physical iPad or
representative desktop GPU was available for this session.

The production build's largest JavaScript asset is about 5.54 MB minified
(1.98 MB gzip). Rapier's pinned `-compat` package embeds its WebAssembly as
base64, while Babylon contributes renderer/material/shader modules. WebGPU is a
separate lazy chunk (~302 KB minified / 77 KB gzip) and is not fetched when no
adapter is available. The dependency/runtime footprint is retained for now rather
than removing simulation or renderer features based on a virtual-GPU benchmark.

## Stage 2 verification and remaining work

Verified in browser: WebGL2 scene startup; stable circular spacecraft motion;
keyboard thrust changes velocity; chase/cockpit/free camera switching; live HUD
and target inspection; construction preview/place/remove; kinetic projectiles
reduce structural integrity and transfer momentum; breaking a joint leaves a
detached body that continues moving; pause/resume and scene recovery. The
390x844 responsive layout shows both virtual sticks without horizontal overflow.
The local Vite production preview and `/v17/index.html` both return successfully.

Not yet verified or implemented: physical iPad Safari/touch hardware behavior,
30 FPS on representative hardware, a public Vercel deployment, persistent saves
for the new sandbox, stress-driven fracture/advanced damage propagation, and
planetary terrain destruction. V17's existing save system remains preserved.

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
