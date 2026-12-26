# Portfolio rendering and loading review

The optimization preserves the existing art and interaction budgets: original mountain and igloo geometry, baked textures, eight-sample crystal refraction, 150,000 contact particles, full project artwork, and the existing 1.5 device-pixel-ratio ceiling. No dependencies were added.

This file is a history: later sections replace parts of earlier ones, and say so. How the page works today is in the last section, [Smooth scrolling on every device](#smooth-scrolling-on-every-device-december-2026).

## Findings and changes

| Bottleneck | Change |
| --- | --- |
| Each igloo block submitted its own draw and material uniforms | One merged geometry and a small float transform atlas retain independent rotation, displacement and seam illumination for every block. |
| Shaders were prepared for the screen but first rendered into HDR targets | Prepare against the actual target configuration, restoring renderer state immediately. This avoids compiling a second color-space variant on the first draw. |
| Night calculations ran even when daylight mixed them away | Skip night sky and relief calculations in full daylight; skip the identity color-grade pass in full night. Theme transitions still interpolate normally. |
| Procedural skies shaded empty star cells and inactive portions of curtains | Skip zero-contribution star cells and retain only the diffuse halo below curtains where the other terms are zero. |
| Each RGB refraction sample projected and fetched the same fallback | Compute the fallback once per fragment while retaining all eight dispersion samples. |
| 150,000 grains occupied 262,144 simulation pixels | Pack them into 150,016 pixels. All grain positions and physics remain present; eight float textures together save approximately 13.7 MiB. |
| Audio and later sections competed with the opening scene | Load the hero first, then stage crystals/rings (since December 2026 directly after it, without timers). Audio starts after hero readiness or the first earlier gesture. |
| Each section downloaded and started its own decoders | Reuse a renderer-scoped Draco/KTX2 worker pool; release workers after 30 seconds without loading work. |
| Hidden landscape work and static accessibility scenes kept updating | Stop hidden snow/ice/measurement work. Reduced-motion rendering becomes demand-driven, with redraws for scroll, theme, resize, details and social selection. |
| Public assets revalidated on every visit | Cache local scene/audio/font/image assets for one hour, with mandatory revalidation after expiry. These non-hashed URLs are deliberately not marked immutable. |

## Measurements

Recorded against production builds in local headless Chrome on Intel Iris Xe / Direct3D11. Mobile dimensions were emulated at 390 x 844 with device scale factor 3 (the site still caps rendering DPR at 1.5). The slow-network comparison disabled the HTTP cache and used 5 Mbps download, 1 Mbps upload and 80 ms latency.

| Metric | Before | After |
| --- | ---: | ---: |
| Hero draws per animated frame, daylight | 104 | 35 |
| Contact simulation pixels | 262,144 | 150,016 |
| Static reduced-motion GPU draws after settling | Continuous | 0 |
| Landscape-ready time, simulated mobile / 5 Mbps | 13.12 s | 10.63 s |
| Completed resource body bytes at landscape readiness, same run | 7.42 MB | 4.67 MB |

Landscape readiness is the first animation frame observing the loader's ready state; it is not the end of the authored introduction or a Core Web Vitals score. Later assets continue loading in the background. These are controlled local observations, not guarantees for every device or network.

The initial CPU profile contained shader-initialization stalls lasting over a second. After target-correct preparation, the captured startup no longer had those multi-second stalls. Frame timing remains dependent on GPU, thermals and browser scheduling; the night crystals are still the heaviest part of the scene. Physical iOS and Android hardware has not been tested.

## Initial loader follow-up

The loader screenshot prompted a separate startup waterfall review. The hero was behind a client-only dynamic import: landscape requests began around 2.1 seconds after navigation, and Basis decoder requests only began around 4.4 seconds. The hero script is now discoverable in the initial HTML (WebGL still mounts only after the browser support check). Eleven fetch preloads start its six large texture maps, igloo geometry and four decoder resources early. Crystals/rings remain lazy-loaded. Fetch mode and credentials match the consumers to avoid duplicate downloads; large binary hints have low priority.

At 1280 x 800, 5 Mbps download / 80 ms latency, the before/after cold-loader comparison was **11.04 s → 8.22 s**. A second run with an empty HTTP cache measured **8.24 s**, followed by **1.00 s** on a cached return visit. The loader measurement observes its ready attribute, before its existing fade and authored entrance sequence. Texture quality, geometry, animation timing and the ready condition are unchanged. These desktop-viewport measurements are separate from the mobile comparison above.

`npm run test:loader-browser` checks early HTML resource discovery, one request per hinted asset, full landscape readiness and cache reuse on return. Set `AUDIT_SLOW=1` for the throttled run. Its report is written to `.preview/loader-verification.json`.

## Verification and reproduction

- `npm run build`: production compilation and TypeScript.
- `npm run test:rendering`: every ice vertex/index/UV/emission value survives batching, transformed positions match the original per-block matrices, all 150,000 grains have unique simulation texels, and shader preparation restores renderer state on success or error.
- `npm run test:performance-browser`: actual WebGL draw counts, zero idle draws in reduced motion, event-driven redraws, and mobile resolution.
- Existing theme, landing, sky, particle, effects and scroll browser suites exercise light-first persistence, all detail pages and covers, animation/reversal, pointer-driven fluid interaction, audio, touch/keyboard behavior and reduced-motion stillness.
- `npm run benchmark:browser`: production load metrics, resource sizes, long tasks, draw counts and frame-time percentiles, written to `.preview/perf-*.json`.

Set `PORTFOLIO_URL` to the running production URL. Optional benchmark variables: `AUDIT_LABEL`, `AUDIT_MOBILE=1`, `AUDIT_SLOW=1`; use `CHROME_BIN` if Chrome is outside the standard locations. Run benchmarks without other browser tests or builds competing for CPU/GPU resources. Timing comparisons should use the same machine, viewport, network profile and motion setting.

## Startup and first-scroll correction (November 2026)

The earlier ready attribute meant assets had decoded, before the first composited frame. Crystal readiness was likewise published before shader preparation. A cold-start probe also observed multi-second shader-link stalls and a roughly 14.7-second delay before the interface entrance began after an immediate scroll.

- Prepare the hero and postprocessing shaders asynchronously against HDR targets, including bloom's blur variants. Dismiss the loader after the first composited hero frame.
- Retain the current scene until the next scene finishes its shader preparation and texture upload. Keep the original scroll destination and resume toward it when ready, including reverse loop input. The next-scene caption has been removed.
- (Replaced in December 2026: there are no timers any more.) Start preparing crystals 250 ms after the first hero paint, then prepare the ring passage 1.8 seconds after crystal readiness. This runs during the restored long entrance, with scroll intent still able to start the required work sooner.
- Match [Igloo's live intro](https://www.igloo.inc/) at its uncompressed 8.2-second duration: ice at 1.1 seconds, camera travel from 2 to 7.5 seconds, interface entrance at 4.5 seconds and terrain completion at 8.2 seconds. Preserve the original easing curves and reduced-motion endpoints. The initial loader still fades in 0.35 seconds, without an additional empty lead.
- (Replaced in December 2026: nothing is resized any more.) Adjust rendering DPR in quarter steps when sustained frame time exceeds 22 ms. Restore detail after eight seconds of frame times below 18 ms. Resize the composer with the renderer so its buffers follow the same budget.
- Rebuild the canvas and GPU resources once after a lost WebGL context, using DPR 1. A second interruption presents a retry button. A theme-matched clear color prevents the default black background showing during initialization.
- In reduced-motion mode, invalidate on wheel, navigation key and touch input as well as scroll position changes. Boundary input can change the loop destination while native scrollY stays at zero.

`npm run test:startup-browser` deliberately delays the first crystal's geometry, immediately scrolls after hero readiness, checks that the hero stays on screen, releases the download, verifies the requested transition and samples actual screen pixels for all-black output. It then forces a WebGL context loss and verifies a new canvas reaches readiness. Screenshots and timing samples are written to `.preview/startup-*`.

Sound preference and actual playback are now separate. The audio context attempts autoplay immediately without starting asset downloads; recordings still load after hero readiness or an earlier gesture. The control says `On` only when loop sources are playing through a running context, and `Enable` when browser permission is pending. Clicking a blocked sound button unlocks the existing context instead of accidentally muting it. An explicit mute survives unrelated gestures.

`npm run test:audio-browser` tests both Chrome autoplay policies, measures a nonzero signal at the master gain, checks one-click unlocking and explicit mute, and verifies unmuting reuses the seven loop sources. Browser autoplay restrictions still apply: visitors whose browsers block audible autoplay must click, tap or press a key before playback can start. Physical mobile devices have not been tested.

Before restoring the reference pacing, validation passed for the production build and TypeScript; all 41 unit checks across audio, landing, rendering, journey and theme; and browser suites for startup/recovery, both audio policies, desktop/mobile landing, rendering budgets, effects and scrolling. That version recorded a 16.7 ms median and 16.9 ms p95 scroll frame interval, with the accelerated interface entrance at 4.24 seconds in the delayed-geometry scenario. These are historical local observations, not device or network guarantees.

## Reference pacing and continuous scrolling follow-up

The earlier 3.6-second entrance was too fast for the requested feel. The current animation restores the live reference's 8.2-second timeline and gives scrolling a softer critically damped response (rate 10 instead of 14), preserving bounded speed, continuous velocity, immediate reduced-motion positioning and loop continuity.

Runtime PMREM environment filtering caused a large main-thread/GPU pause during the first crystal load. `scripts/bake-crystal-environment.mjs` now prefilters the existing EXR once. The resulting 384 × 512 half-float cube-UV texture is packed losslessly into `public/scene/textures/crystal_environment.bin.gz` (758,079 bytes). It retains HDR highlights and the same filtering/layout used by the renderer. The download is approximately 499 KB larger than the EXR, happens after the hero paint, and avoids repeating the filtering during animation. Older browsers or an unavailable baked resource fall back to the original EXR path.

Run `node scripts/bake-crystal-environment.mjs` after changing the source environment. This uses local Chrome and requires no extra dependency. The rendering unit suite checks the texture dimensions, mapping, precision, finite samples and HDR range. The landing browser suite checks the actual slower ice reveal, scene readiness during the entrance, use of the baked texture without EXR fallback, and absence of the waiting caption. A local run recorded 8.68 seconds from hero readiness to terrain completion, with crystals prepared at 5.86 seconds. The existing forced-delay and context-loss suite continues checking safe rendering without a waiting caption.

Current validation passed: production build and TypeScript; all 33 journey, landing and rendering unit tests; and browser suites for reference-paced landing, cold scrolling/context recovery, scrolling and mobile controls, and rendering budgets. The final scroll sample recorded a 16.7 ms median and 17.0 ms p95 frame interval. Reduced-motion scenes still perform no idle GPU draws.

## Continuous-scroll review (13 November 2026)

Reviewed the production build and the live Igloo reference with actual Chrome wheel input and screenshots. Normal desktop settled scenes were already near 60 fps; continuous input under 4× CPU throttling exposed the remaining hitches, especially around crystals and the ring passage.

- Scope scroll-driven opacity variables to their individual overlays, instead of invalidating the entire `#app` subtree. Contain label/measurement layout, update only the active crystal's temperature, and skip unchanged SVG/text writes.
- Stop measuring the pinned canvas on scroll. Coalesce viewport resize bursts over 150 ms so changing mobile browser chrome does not repeatedly rebuild render buffers during a gesture. (Since December 2026 it does not rebuild them at all.) Actual viewport resizing and rotation remain supported.
- Skip all seven fluid passes while the field is exactly zero. The first moving pointer wakes the original fluid algorithm, including every pressure iteration and the full decay tail. Particle simulation, all 150,000 grains, original textures, geometry, eight refraction samples and DPR limits remain intact.
- Prepare both particle MRT buffers and all shape textures before allowing entry into the rings. Ring readiness now waits for particle preparation as well as its visible materials.

At 1280 × 800 on the same Intel Iris Xe host, a sampled sequence of 65 wheel inputs under 4× CPU throttling changed as follows:

| Measurement | Before | After |
| --- | ---: | ---: |
| Frames longer than 50 ms | 148 / 401 (36.9%) | 66 / 542 (12.2%) |
| Crystal median / p95 frame interval | 50.0 / 83.3 ms | 16.8 / 66.6 ms |
| Ring median / p95 frame interval | 33.5 / 83.3 ms | 33.1 / 50.3 ms |
| Style recalculation time per second sampled | 165 ms | 78 ms |

These are local stress samples, not universal FPS guarantees. The input run took 19.42 seconds before and 17.05 seconds after because the browser processed input more promptly. They precede the additional unchanged-label-write cleanup. A subsequent normal-speed scroll regression check measured 16.7 ms median / 16.9 ms p95. Physical iOS/Android hardware and other browser engines have not been tested.

`npm run test:smoothness-browser` traverses a complete lap on desktop and an emulated 390 × 844 phone, checks every scene and the return seam, and rejects readiness pauses after preparation. Set `AUDIT_CPU=4` to stress the main thread. Its timings are reported, not asserted against a hardware-dependent FPS target; results go to `.preview/smoothness-verification.json`.

Rendering unit checks cover zero-field sleeping, wake-up, retained pressure/decay passes and render-target restoration. The particle browser suite verifies the actual GPU stroke and persistence, all social shapes, 150,000 grains and reduced motion. The scrolling suite covers fractional wheel input, reversal, both loop directions, keyboard ownership, all modal scrolling modes, resize and rotation. The startup suite verifies delayed resources and WebGL recovery.

### Sound on each visit

Fresh loads and reloads continue to default to enabled, including after a previous explicit mute. A persisted `pageshow` now enables sound on a Back/Forward-cache return too. Click-time unlocking supplements pointerdown, touchend and keyboard gestures for browsers that grant activation on release. Explicit muting still lasts for the current visit. The mixer now retains an existing gain ramp when its destination is unchanged, eliminating repeated identical automation events during steady scenes.

The audio browser suite passed both blocked and permitted autoplay policies, measured a nonzero output signal, verified seven reused loops, reloaded after muting, and exercised a simulated persisted `pageshow`. The effects suite also passed all 18 decodes, detail cues, tab suspension, glitches and reduced motion. Audible autoplay remains subject to browser policy; when blocked, the first eligible click/tap/keypress unlocks the prepared context. The control reports `Enable` while permission is pending rather than falsely claiming that sound is playing.

## Smooth scrolling on every device (December 2026)

The goal was to make every scroll as smooth as the [Igloo reference](https://www.igloo.inc/), on slow phones and laptops too, without changing how the page looks. The result was compared with the original build at 80 scroll positions: desktop and phone, both themes, and reduced motion. At rest only the snowflakes and shooting stars differ, which are random in both.

### What held the scroll up

| What a visitor saw | Cause | Change |
| --- | --- | --- |
| The scroll caught whenever the page lowered or raised its resolution | The canvas and every buffer behind it were resized: 32 allocations in one lap | The canvas and buffers keep their size, and the scene is drawn into part of them |
| Everything was rebuilt, and the scroll position rewritten, when a phone's address bar moved | The canvas followed the visible height | It keeps the tallest height, and the page hides what is below the screen |
| The first scroll through each section stopped for 100 to 250 ms | Shaders, textures and buffers were made by the first frame that used them; some shaders were prepared with settings that did not match and were built twice | Everything is built, uploaded and drawn once beforehand, in small pieces between frames |
| Scrolling right after the landing was held for up to three seconds | Timers kept the crystals and rings back, and the particle shapes took four seconds to compute | Their files follow the landscape's directly, and the shapes take 0.7 seconds |
| On a slow connection, scrolling also waited for the sounds | The three largest recordings downloaded together, at the same time as the crystals | The scene's files go first |
| Motion was uneven although the frame rate was fine | Steps were measured when the script ran, not when the screen refreshed, and snow moved in fixed steps of 1/60 second | Motion follows the display's clock (`frame-clock.ts`) at any refresh rate |
| Crystal labels froze for 0.65 seconds and then dropped into place | Their reveal animated `transform`, which also holds their position | It animates `translate` |
| The intro paragraph stayed when the heading beside it had faded | Its transition began again on every scrolled frame | Its lines fade together with the heading |
| iPhones that end at iOS 15, and Android browsers from before 2022, stayed on the loader or showed an empty page | Newer script syntax, and a height given only in `svh` | `browserslist` compiles for Chrome 93, Firefox 98 and Safari 15.4, and a `vh` height comes first |
| The contact particles stayed in a single point on graphics chips that cannot draw into full floats | The simulation knew nothing else | It falls back to half floats |
| The first touch of a phone's screen held the page for about 50 ms | Browsers allow sound at that moment, and the change of the sound's state rendered the whole page and scene again | Only the sound button renders (`sound-toggle.tsx`) |
| After a dropped connection or a shortage of memory while loading, scrolling stopped for good before the section that was missing | Each section was tried once, and unpacking workers that cannot start never answer | See [When something does not load](#when-something-does-not-load) |

### Less work in every frame

On the graphics chip:

- One pass finishes the image (bloom, grade, frost, display conversion) instead of up to five. The canvas no longer carries multisampling and depth that nothing used.
- The night sky reads its noise from a small texture, which each visitor's own chip bakes once (`sky-lattice.ts`). The aurora is only shaded where its folds reach.
- The crystals' sky is drawn after the ice that hides most of it, and the background they refract is drawn once and copied instead of drawn twice.
- The landscape is clipped to the rows that the rising mist leaves visible, and skipped once there are none. Layers at zero strength are not drawn.
- The crystal ice has its own material (`crystal-ice.ts`) with the arithmetic it uses and none of the paths it does not.

In scripts and styles:

- Positions are worked out once per frame instead of once per render call. The final passes share one render call, and the blur passes repeat stored commands. Those come from three's internal records (`direct-passes.ts`): look at the glow after updating three.
- The pointer is only tested against the blocks of ice triangles that its ray can meet (`block-raycast.ts`), and only while a crystal can be used.
- The vertex shader moves the snow. The particle fluid rests twelve seconds after the last stroke.
- The opacities that change on every scrolled frame are registered as not inherited, so the browser restyles one layer and not everything inside it.

### When a device falls behind

The page aims for 60 frames per second. After half a second of late frames it draws about a quarter fewer pixels, down to 60 % of the canvas's width and height (`resolution.ts`). Fewer pixels only help when the graphics chip is the slow part, so the page asks it 16 ms into a frame whether it is done. A slow processor gets round to that question too late for the answer to mean anything. Then the page tries fewer pixels for a second, and keeps them only if the frames come at least a tenth sooner. It returns to full resolution when there is room, and waits longer after each attempt that fails.

### Loading

The crystals' files follow the landscape's at once, while those are still being unpacked, and the rings' follow the crystals' (`downloads.ts`). Its two lists must name exactly what the sections ask for, which a test checks. The sounds have low priority and the long loops load one after the other, so that the scene comes first on a slow connection. A worker unpacks the plain textures, and another computes the particle shapes and fills the images the simulation reads. Whatever needs the page itself takes turns between frames (`shader-preparation.ts`), so scrolling goes on meanwhile. What the entrance needs is finished behind the loading screen: the igloo, the entrance text, the captions, and the shaders that Direct3D builds a second time when it first draws with them.

### Memory

Phones close pages that use too much memory, and with too little of it the page used to lose its graphics or stop loading. Once everything is loaded the page now needs 244 MB instead of 429 MB.

- Textures, particle volumes and grain positions leave ordinary memory once the graphics chip has them (`upload-once.ts`). Nothing may read them again afterwards. The crystals' shapes stay, because the pointer is tested against them.
- The unpacking workers, about 100 MB, close three seconds after the last section instead of thirty.
- The recordings are unpacked one at a time. While the browser unpacks one it needs twice its size.

### When something does not load

- A section that fails is tried again after 1, 2, 4, 8 and then every 15 seconds, and at once when the connection returns (`keep-trying.ts`). After four failures the journey no longer waits for it, so visitors still reach the other sections and the contact buttons. It appears as soon as it is in.
- Workers that have not answered for 30 seconds, counted while the page is visible, are replaced (`asset-decoders.ts`).
- When a phone takes the graphics away, the scene waits until the browser grants them again and rebuilds itself. If that happens twice within a minute, it shows a button instead.

### Measurements

Production builds in headless Chrome on an Intel Iris Xe, original build and this one in turns. "Slow" means a CPU slowed down four times. Laps are fast scrolls through the whole page and back to the start.

| | Before | After |
| --- | ---: | ---: |
| Laptop, light theme: frames per second | 54 to 57 | 60 |
| Laptop, light theme: frames that came late | 5 to 10 % | 0 to 0.1 % |
| Laptop, light theme: longest frame | 83 to 133 ms | 20 to 33 ms |
| Slow laptop, dark theme: frames per second | 41 to 42 | 50 to 54 |
| Slow laptop, dark theme: frames that came late | 30 to 31 % | 11 to 17 % |
| Slow laptop, dark theme: longest frame | 100 to 117 ms | 50 ms |
| Slow phone: frames per second | 34 to 38 | 50 to 51 |
| Slow phone: frames that came late | 37 to 43 % | 15 to 17 % |
| Slow phone: longest frame | 100 to 150 ms | 50 ms |
| Slow phone, first scroll while the rest loads: longest frame | 267 ms | 83 ms |
| Slow phone, first scroll: held before a section for | 1.6 s | 0.2 s |
| Script per frame | 4.6 ms | 1.5 to 2.8 ms |
| Graphics chip per frame at a phone's size | 4.2 to 5.4 ms | 2.9 to 3.5 ms |
| Everything ready, fast connection | about 9 s | about 3.6 s |
| Crystals ready, 10 Mbit/s | 12.9 s | 9.2 s |
| Rings ready, 10 Mbit/s | 20.9 s | 11.9 s |
| Memory of the page once loaded | 429 MB | 244 MB |

At a four-times slowdown some frames still come late, mostly in the crystal sections, where the labels follow the ice as real text. The 10 Mbit/s line is an HTTP/2 connection with a delay of 40 ms that follows the browser's priorities.

These are local observations on one computer, not promises for every device.

### Checks

`npm run test:rendering` covers the new parts: the snow's path against 90 seconds of the original steps, the particle shapes, the unpacked textures, the resolution control, the order of the downloads, the display clock, the pointer test, the blur passes and the repeated tries. `npm run test:recovery-browser` breaks files and workers of every section, keeps one section away altogether, and takes the graphics away. All thirteen browser suites pass against this build. Repeat them after changing the scene, and compare pictures of both themes: most of these changes are meant to be invisible.

Not tested: physical phones and tablets, Safari and Firefox, and real devices with iOS 15 or an old Android browser. Those were imitated in Chrome by removing the features they lack.
