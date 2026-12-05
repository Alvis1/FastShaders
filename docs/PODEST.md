# Podest

A standalone full-screen viewer for TSL shaders — drop a file, get a shader on a
3D object filling the screen. It is one self-contained HTML page
([`podest.html`](../public/podest.html)) with no build step and no framework, and it is
built to run on a pedestal display for **weeks** with nobody touching it.

Podest is a *player*, not an editor: it shows shaders exported from FastShaders
(or any TSL module in the same format) and lets you tune whatever properties
they expose.

## Opening it

| Where | URL |
| --- | --- |
| The editor's toolbar | the **P** button — a new tab on the web, its own app window on desktop |
| GitHub Pages | `<origin>/FastShaders/podest.html` |
| alvismisjuns.lv | `https://alvismisjuns.lv/fastshaders/podest.html` |
| Desktop app | its own window, opened by **P** |
| `npm run dev` | <http://localhost:5173/FastShaders/podest.html> |
| Self-hosted | `<wherever you put it>/podest.html` — see [Self-hosting](#self-hosting) |

## Showing something

**Drop a file anywhere on the page** (or click the panel's drop tile to pick
one):

- **Shader** — `.js`, `.mjs`, `.tsl`, `.txt`. A FastShaders export, or any ES
  module that default-exports a TSL `Fn` and imports from `three/tsl`.
- **Model** — `.glb`, `.gltf`, `.obj`. Becomes the mesh the shader runs on, adds
  a *Loaded model* entry to the geometry picker and selects it.
- **Gaussian splat** — `.splat`, `.spz`, `.ply` (a Gaussian-splat PLY without
  spherical harmonics), `.ksplat`, up to 1,000,000 splats. Loaded like a model;
  a shader exported from a Splat Output cuts, recolours and moves it, any other
  shader leaves it as it is. A refused file names why (and, for a training
  `.ply`, the conversion to `.splat`).
- **Archive** — `.zip`. Unzipped in the browser; the first shader and the first
  model inside are loaded. If a drop contains a `.zip`, the zip wins and the
  other files in that drop are ignored.

A shader and a model can be dropped together. Nothing prompts on a drop, with
one exception: a `.glb` exported by FastShaders that carries its shader asks,
naming the file, before running it (the model loads either way; a shader
dropped with it wins, and zips and the work folder never ask). The other
confirmation guards *Enter VR*.

Loading a **different** shader clears the tuned property values, so a folder of
unrelated exports whose uniforms all happen to be called `property1` cannot
inherit the previous piece's tuning. Re-loading the same source keeps it.

### It looks as it did in the editor

A piece in Podest is drawn the way the FastShaders preview drew it: the same
camera (20° field of view at distance 8), the same light rigs, the same
primitives, and a dropped model at **its own size**. As in the editor, a `.glb`,
`.gltf` or `.obj` is only centred (its node transforms baked in), never scaled,
so a shader reads positions in the units the model was made in, and the camera
moves back or in to frame it. (Until 2026-12-01 Podest shrank every model to
1.6 units while the editor kept its size, so any shader that reads position
looked different.) In VR a dropped model is shown at that **actual size**, one
model unit to one metre: a statue modelled in metres stands life-size, a piece
modelled in centimetres is a hundred times larger. The headset layout follows
the piece. You start 2.5 × its frame away (never closer than 0.6 m). The
no-go ring and the walkable disc scale with it (the disc never under 30 m). A
piece shorter than eye height floats centred at 1.4 m as before, and a taller
one stands on the floor.

Every FastShaders export carries the preview settings it was made with (the
`FASTSHADERS_PROJECT_V1` block at the end of a `.js`; a single `.glb` carries the
same block). Loading a **different** shader takes from it:

- its **tuned property values** and their slider bounds — always, since they
  are part of the artwork and the module itself still holds the untuned numbers;
- its **lighting**, **background** and **subdivision** — while *Use the look
  saved in the file* is ticked (the default). A setting the export does not name
  is the editor's default: Studio light, background `#808080`, subdivision 64.

Changing the light or background by hand afterwards holds until the next
different shader. Reopening the last file after a reload does not take the
file's look again, so what you changed survives. A shader that is not a
FastShaders export (no block) changes none of these.

## The panel

Top-right; click its header to collapse it. It wears the editor's dark theme
(the colours of `src/styles/tokens.css`, copied, since this page has no build
step). Top to bottom:

**Work folder…** — pick a folder of exported shaders and every `.js`, `.mjs`,
`.tsl` and `.zip` inside it — and every model (`.glb`, `.gltf`, `.obj`) and
Gaussian splat (`.splat`, `.spz`, `.ply`, `.ksplat`) — appears in a dropdown
(up to 512 files, 3 levels deep). With two or more, **◀ ▶** appear on either
side of the title over the artwork and step through the list in folder order;
they stay in fullscreen and presentation mode, and keep showing even with the
title switched off. The keyboard's `←`/`→` do the same. A model entry puts that model on screen and names it in the
title; without a shader of its own it wears the shader already showing. If the
folder holds a `.glb`, Podest asks once, right after the pick, whether a
FastShaders shader stored inside one may run — yes runs each `.glb`'s own
shader with its model (in the sandbox, like a `.js`), Cancel shows the models
alone. The answer lasts until the next pick. Then:

- **Cycle** — show each one in turn (needs at least two)
- **Shuffle** — random order
- **seconds** — how long each shader stays up (5–3600, default 30)

The next entry is read ahead at the start of each stay, so a cloud-synced file is
already hydrated when its turn comes. The folder itself **cannot be remembered**
across a reload — re-granting access needs a fresh click every time — but the
last shader *shown* still comes back on its own (see below).

**Drop tile** and the **loaded** summary — what shader and model are on screen.

**Fullscreen** (the blue button) — enters presentation mode. On a headset this button
becomes **Enter VR** instead.

**Scene**
- Geometry — Sphere · Cube · Plane · Teapot · Bunny (+ *Loaded model*)
- **Spin** — turntable; its speed slider (0.1×–4×) appears only while spinning
- **Show model materials** — appears once a model is loaded; swaps between the
  shader and the model's own PBR materials
- **Reset view** — back to the saved framing
- **Light** — the editor's light rigs: Studio · Moon · Laboratory · No light
  (*Environment map* appears while an export that is lit by its own map is shown)
- **Background** — scene colour (default `#303540`; an export sets its own)
- **Use the look saved in the file** — see above (on by default)
- **Show FPS and frame time** — a top-left readout. This is the *presented*
  frame period, so it reads the display's refresh rate until the shader actually
  misses frames. Off by default and completely silent when off.

**Unattended** (both on by default)
- *Reopen the last file after a reload*
- *Return the view after 90 s idle*

**Title** — *Show the name over the shader*. The name is taken from the dropped
file (underscores read as spaces); click it to change its text and colour. Only
a name you typed is remembered — an auto-derived one does not outlive the shader
it came from.

**Properties** — one row per uniform the loaded shader exposes: a number box, a
slider and editable min/max bounds (colour properties get a colour picker). The
bounds are remembered per name; the values ride the session record. The number
boxes show a dot whatever the system's language and take `.` or `,` (the
editor's rule, `src/utils/numberField.ts`); a value that is not a number puts
the box back, and a stored bound that is not a pair of finite numbers is
guessed afresh.

## Presentation mode

The floating **⛶** button (bottom-right) hides every control and shows only the
artwork and, if enabled, its title. **⤡** leaves.

Presentation mode is deliberately **wider than the browser's Fullscreen API and
is remembered**. Fullscreen can only be entered by a click, and an unattended
pedestal has nobody to click after a browser auto-update or a power blip — it
would come back windowed with the panel sitting over the artwork and, worse,
with no screen wake lock, so the display would blank at the OS idle timeout and
stay black for the rest of the week. So entering ⛶ once at install survives every
restart.

To get the controls back: press **⛶**, then **Esc**.

`?present=1` pins presentation mode for a kiosk launcher. Note that it is read
once at load and never cleared, so on a URL carrying it the ⛶-then-Esc escape
does not restore the chrome — edit the URL instead.

While presenting, Podest **hides** the panel, the drop hint, the error banner and
the animation controls, and **keeps** the title, the FPS readout if you enabled
it, the faded ⛶, and the microphone light — that light is a privacy indicator,
and an indicator that disappears exactly when the machine is left unattended
would be the worst possible behaviour.

The screen wake lock is requested at boot, on entering presentation mode, when
the tab becomes visible, and again every five seconds — platforms drop locks on
their own, so the only robust approach is to keep asking.

**90 s idle → the view returns** to the framing that was on screen when
presentation mode was entered. A visitor spins the model and walks away; the
exhibit should not stay where they left it.

## Running unattended

Everything below is on by default and needs no configuration.

**It reopens itself.** The last drop — shader, model, geometry, title and the
**tuned property values** — is mirrored to IndexedDB and replayed at boot. The
tuning is part of the artwork; losing it to a reload would quietly show the wrong
piece. A file dropped while the restore is still loading always wins. (Turn
*Reopen the last file after a reload* off and the record is deleted.)

**The 3D stage is disposable.** Everything on screen is re-derivable, so if the
renderer dies the stage is rebuilt and the whole state replayed — invisibly.
Failures that trigger a rebuild:

- **Device loss** — detected three ways, including the case where three.js
  swallows the reason and never calls its own callback.
- **A stall** — a 5 s heartbeat carries the renderer's cumulative draw-call
  count; no heartbeat or no progress for 30 s is a restart. The watchdog pauses
  while the tab is hidden, where a frozen counter is normal.
- **A stage that never starts** — no bridge at all within 45 s of a start, i.e.
  the boot itself died. This is the likeliest failure at install time, and it is
  checked before the heartbeat rules rather than by them.

And one thing is handled without any rebuild at all:

- **Time drift** — three's `time` is a 32-bit float counting seconds since boot,
  so its resolution decays to ~8 ms after a day, ~62 ms after a week and ~250 ms
  after a month, which turns a smooth animation into a slideshow. Podest folds
  the clock **in place** every ~4.4 h at an exact multiple of 2π, so `sin(time)`
  crosses the fold with no visible jump. Only the rare case where the clock
  cannot be reached at all falls back to restarting the stage.

Restarts are floored at 30 s apart; after six consecutive failures it backs off
to one quiet retry every ten minutes. **It never gives up permanently** — a
transient driver fault must not end the exhibit. It says so in a sticky error
banner, which — like every banner — is hidden while presenting, so leave
presentation mode to find out why a stage keeps failing.

**Long playlists stay healthy.** Every shader swap costs one dynamic import that
can never be unloaded from a living document, so every 40th swap rebuilds the
stage — about 20 minutes apart at the default 30 s stay.

Error messages from the shader are rate-limited inside the sandbox (identical
repeats and anything past 20/minute are dropped), so a shader logging once per
frame cannot flood the page. Banners dismiss themselves after 20 s unless the
stage can never work.

### Setting up a pedestal

1. Open Podest on the machine, drop the shader, tune it, name it.
2. Press **⛶** once. That arms presentation mode for good.
3. Optionally point the kiosk launcher at `…/podest.html?present=1`.

After a reboot or a browser update the page comes back presenting, wakes the
display, and reopens the last file by itself. What it cannot do for you: launch
the browser, dismiss an OS update dialog, or survive the machine being logged
out — those stay the operating system's job.

## VR

On a headset the blue panel button becomes **Enter VR** (resolved from
`navigator.xr`, never a user-agent guess). The floating ⛶ keeps its fullscreen
meaning — it is the way out of presentation mode, and repurposing it would strand
a headset that had ever entered one.

Entering VR asks for confirmation whenever it would run a dropped file — a
loaded shader, or a dropped model used as the geometry — because it is the one
moment that file leaves the sandbox. (With only built-in geometry and no shader
there is nothing untrusted to run, so it goes straight through.) The message
reads, with "model" in place of "shader" when only a model is loaded:

> Enter VR shows the loaded shader **outside** Podest's protective sandbox
> (WebXR cannot start inside it). Only continue if you trust where this file
> came from.

WebXR genuinely cannot start in the sandboxed stage — Chromium denies
permissions to opaque origins outright, and Quest Browser can crash on it — so
*Enter VR* opens a top-level popup at the page's real origin and bakes the
current state into it.

In the headset you can move around: press the controller trigger (or pinch) to
aim and release to teleport; with the bare-hand gesture, hold a fist thumb-up to
aim and then fold the thumb down onto your index finger to go — opening the hand
cancels instead. A ring shows where you will land, and an arc of beads connects
you to it; the ring turns amber when
your aim has been clamped to the 1.2 m–30 m ring you are allowed to move in.
The jump happens behind a blink. Hands are drawn from the tracked joints. After
90 s of a completely motionless head — which only happens when nobody is wearing
the headset — the view returns home.

Known limits: the VR view is a visitor moment, not an exhibit, so none of the
long-run guards run inside it; it is silent (see below); and **in the desktop
app Enter VR does not work** — `window.open` returns null in a webview, so
Podest reports the popup as blocked. Use a browser for VR.

## Model animation

A dropped `.glb`/`.gltf` carrying animation clips plays automatically — a
pedestal showing an animated model standing still reads as broken, not paused. A
pill appears bottom-left with **▶/⏸**, **◎** (play in place — hold the model
still and drop the animation's root movement) and **☰** (pick a clip), plus a
scrubber. Right-click or long-press anywhere on the pill also opens the clip
list.

The playhead, clip and toggles survive a stage rebuild. The controls are hidden
in presentation mode — playback chrome over the artwork is exactly what
presentation mode exists to remove.

DRACO- and meshopt-compressed glTF are decoded with three's own decoders, which
Podest loads from `js/decoders/` and hands to the sandboxed stage as bytes. KTX2
(`KHR_texture_basisu`) textures are transcoded for the GPU with three's Basis
Universal transcoder, also handed to the stage as bytes; a texture that cannot
be transcoded falls back to its own image, and the stage's console names the
format it transcoded for.

## Microphone

Shaders built with FastShaders' **Sound** node react to sound. Podest can drive
them: when the loaded shader declares sound uniforms, a round arm light
appears bottom-left. Click it to start, click it again to stop. It blinks red
while listening, and stays visible in presentation mode as the privacy
indicator.

Nothing is recorded — only four numbers (overall level, bass, mid, treble) reach
the shader.

**Podest never arms the microphone on its own**, and that is deliberate rather
than an omission. Permission is keyed to the origin, and Podest replays its last
drop at every boot — so an auto-arm would let a shared file open the microphone
silently at every boot, for weeks, on a machine nobody is watching. A drop never
arms; a drop always disarms.

Two gaps worth knowing: Podest listens to a **microphone only** — a shader
authored against tab/system audio is driven by the microphone here — and the
VR popup is silent.

## Self-hosting

Podest works on any plain static server with no configuration. Copy these files,
keeping the layout, from a build's `dist/` (or the deployed site) — in the source
tree, `public/js/` and `public/models/teapot.obj` are generated at every
dev/build/test start (`npm run sync:generated` writes them on their own) and
are not committed:

```
podest.html                          279 KB
js/a-frame-180-a-01.min.js           1.6 MB
js/a-frame-shaderloader-0.8.js       168 KB
js/fs-splat-0.1.js                    55 KB     only for Gaussian-splat files
js/aframe-orbit-controls.min.js       25 KB
js/decoders/draco_wasm_wrapper.js     58 KB   ┐ only for Draco- and
js/decoders/draco_decoder.wasm       192 KB   │ meshopt-compressed
js/decoders/meshopt_decoder.module.js 29 KB   ┘ glTF models
js/decoders/basis_transcoder.js       57 KB   ┐ only for models with
js/decoders/basis_transcoder.wasm    515 KB   ┘ KTX2 textures
js/decoders/README.md                 14 KB     the Apache-2.0 licence for the Draco and Basis files
models/teapot.obj                    1.3 MB   ┐ only for the Teapot /
models/stanford-bunny.obj            2.4 MB   ┘ Bunny geometry options
images/favicon-podest.svg              2 KB
```

About 6.6 MB in total, or 2.9 MB without the two models — dropping them costs
only those dropdown entries, which then report a 404 in a dismissible banner.
The five decoder files are fetched only when a model that needs them is dropped;
without them a Draco- or meshopt-compressed model fails with "Could not load
the Draco decoder: HTTP 404" (or the meshopt one), while a model whose KTX2
textures are OPTIONAL still loads with its fallback images after the same kind
of banner — only one that REQUIRES `KHR_texture_basisu` fails. Every other model
is unaffected. Everything resolves relative to
wherever `podest.html` sits, and nothing outside these files is fetched: no
CDN, no web font, no analytics.

An `http(s)` server is required (`file://` will not work). Podest ships no
Content-Security-Policy of its own, so a policy your host sends is the only one
in effect — it must permit `srcdoc` iframes and `blob:` URLs.

## Security model

Dropped and shared shader code is treated as **adversarial**. It runs only
inside a sandboxed iframe with no same-origin access, so it cannot reach the
page, its storage or the drop UI; the two sides exchange nothing but
postMessages, and messages are accepted by frame identity. A dropped `.gltf` can
name buffers and textures by absolute URL, so the stage allowlists `blob:` and
`data:` and neutralises everything else — a shared file cannot phone home with
the viewer's IP.

A `.glb` can carry a FastShaders shader. Podest runs it only after you say yes,
only inside the sandbox (like a dropped `.js`), and strips it out of the model
before the stage, the session mirror or the VR window see the file. Both of
those documents also switch the loader's model-shader path off for good, so
nothing inside a model can run there on its own.

The one deliberate crossing is *Enter VR*, which is why it asks first.

## Limits

| | |
| --- | --- |
| Shader source remembered | 24 M characters — a larger shader still loads; the panel says it will not be restored |
| Model remembered | 64 MB — a larger model still loads; the panel says it will not be restored after a reload |
| Zip | 512 entries, 96 MB inflated, 512-byte names; STORE + deflate only |
| Work folder | 512 files, 3 levels deep |
| Title | 120 characters |
| KTX2 textures | 8192 px per side, 4096 whenever the file cannot reach a compressed format — no compressed format on the GPU, an ETC1S file on an ASTC-only GPU, or a raw (never-transcoded) KTX2 |

## Reference

**Query parameters** — `?present=1` only.

**Keyboard** — `Esc` closes the clip menu and leaves fullscreen; `Enter`/`Space`
on the title opens its editor; arrows / `Home` / `End` scrub the animation
timeline when it has focus; `←`/`→` step through the work folder like ◀ ▶
(also in fullscreen and after a click on the 3D view, but not while a field,
list, slider, the timeline or a menu has the keys). There are no other global
shortcuts.

**Remembered settings** (per browser): spin and its speed, background colour,
per-uniform slider bounds, title text, title colour and whether the title is
shown, FPS readout, auto-restore, presentation mode, idle view return, animation
play/in-place, and the shuffle and seconds settings. The loaded file, its tuned values and the geometry live in
the IndexedDB session record instead; the work folder and the animation clip
index are not remembered at all.

## For developers

`podest.html` has no build step — it is copied verbatim into every deploy, which
is why its asset references are relative and why it receives no CSP meta tag.
Several parts of it are hand-maintained twins of editor modules. `fit-bounds`,
`gltf-anim` and the VR locomotion layer are pinned by tests under `src/`
(`previewFitBounds`, `previewGltfAnim`, `podestVrNav`) rather than by any sync
step. The microphone band analysis and the zip reader are hand-kept copies too,
each pinned by a test (`soundAnalysis`, and `zipReader` plus `podestLimits`) —
change them together with their originals. The microphone's values reach the
stage as ONE `fs:uniform-set {values}` message per animation frame (and one for
the zeroing on stop); sliders send `fs:uniform`, and the stage applies both
through the same `setUniform`. On desktop it is opened by a small Rust command
that must keep `disable_drag_drop_handler()` — without it the OS swallows every
HTML5 drop and a drag-drop-first page cannot be given a file at all.

See `CLAUDE.md` for the full conventions.
