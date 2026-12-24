# Intro models

The two models the intro window's models slide drops onto its 3D view
(`src/intro/ModelScene.tsx`); the figure is also the multi-mesh slide's model
(`src/intro/MeshesScene.tsx` — its 15 meshes). Fetched only when a slide that
uses them first shows.

| File | What | Source |
| --- | --- | --- |
| `rodin.glb` | Rodin's *The Thinker*, untextured | Scan The World's "The Thinker at the Musée Rodin, France", [CC BY-SA 4.0 via Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Scan_the_World_-_The_Thinker_(Auguste_Rodin).stl), simplified to ~1/10 of its 837,482 triangles in Nomad Sculpt and exported from Blender; this file is CC BY-SA 4.0 too. MEASURED identical 2026-11-29: the same 77.32 × 102.92 × 130.00 mm extents, every sampled vertex within 0.5% of the height of the scan's. Copied byte for byte from the `a-frame-shaderloader` repository's `objects/rodin.glb` |
| `PoseableFigure_02.glb` | A poseable mannequin with one skinned walk cycle (`mixamo.com_remap`) | A model the author bought from a 3D model store, used under its store licence; the walk cycle is an Adobe Mixamo animation, retargeted with Auto-Rig Pro. The author's working copy is in `private/test-objects/` |

`src/intro/introScenes.test.ts` reads both files: it pins that a drop of the
figure ASKS "Only Mesh / Mesh with Materials" and a drop of Rodin does not,
which is what the slide shows.
