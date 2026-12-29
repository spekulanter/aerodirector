# Ready-made openings and closings

Nineteen videos, 2560×1440, 60 frames per second, HEVC with AAC sound. They
belong to AeroDirector and are built into the program. `suciastky`, `stavebnica`, `rontgen`, `vrstvy`,
`skladacka` and the two `roztiahnutie` last 8 s, the others 6.5 s.
The five `dovnutra` last 11.8 s. Their last 1.4 s are a tail: the camera flies through the lens of the drone,
and the film's first shot appears in its hole (transition `lens`, `into_film` in `intros.rs`). The size of the
hole in every frame and the formula of the transition belong together.

- The drone is a generated product picture of a small white folding drone, seen from six sides. It
  carries no logo and is no maker's picture. Propellers, light, trails and camera moves are
  rendered on top of it.
- Those of 8 s and longer are different: the whole drone is a 3D model made for these videos, outside and
  inside, after official dimensions and published photographs: a DJI Mini 3 in `suciastky`,
  `stavebnica`, `rontgen` and `dovnutra3`, a Mini 4 Pro in `vrstvy` and `dovnutra4`, a Mini 5 Pro in
  `skladacka` and `dovnutra5`, a FIMI X8 Mini V2 in the two that end with `8mini` and a FIMI X8 SE
  in the two that end with `8se`. The inside of the FIMI drones is imagined, no photographs of it were
  found. Nothing was taken from another model, and they carry no logo or name of a maker. Rendered in Blender (Cycles).
- Music and sounds were generated for these videos with GPT's Sound skill and mixed to the moments of the
  picture. Every opening has its own music; its loudness is about -17 LUFS and it ends in silence. In the
  `dovnutra` the music stops when the camera passes the lens, because the film's music begins there.
- `aero_studio::intros()` names them and turns a copy into the frame rate of the film that uses it.
- Nothing is written in them, so they suit every film. The name of the film stands over its first shot.
- The small previews of the interface are in `apps/desktop/ui/public/intros`.

People add their own in the Studio (tab Intro); those live in the app's data folder with a list
beside them (`own_intros.rs`) and never here.

A new built-in one needs three things: `<id>.mp4` here, `<id>.mp4` with `<id>-0.jpg` to `<id>-3.jpg` there,
and a line in `crates/aero-studio/src/intros.rs`. It should begin and end in black, and the drone
is whole again at the end: the owner wants no opening that leaves it in parts.
