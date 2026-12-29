# Ready-made openings and closings

Eight videos of 6.5 s (`suciastky` 8 s), 2560×1440, 60 frames per second, HEVC with AAC sound. They belong to
AeroDirector and are built into the program.

- The drone is a generated product picture of a small white folding drone, seen from six sides. It
  carries no logo and is no maker's picture. Propellers, light, trails and camera moves are
  rendered on top of it; the sounds were generated for these videos.
- `suciastky` is different: the whole drone is a 3D model made for this video, outside and inside,
  after official dimensions and published photographs of a DJI Mini 3. Nothing was taken from
  another model, and it carries no logo or name of a maker. Rendered in Blender (Cycles).
- `aero_studio::intros()` names them, says where the name of the film has room and turns a copy into
  the frame rate of the film that uses it.
- The small previews of the interface are in `apps/desktop/ui/public/intros`.

People add their own in the Studio (tab Intro); those live in the app's data folder with a list
beside them (`own_intros.rs`) and never here.

A new built-in one needs three things: `<id>.mp4` here, `<id>.mp4` with `<id>-0.jpg` to `<id>-3.jpg` there,
and a line in `crates/aero-studio/src/intros.rs`. It should begin and end in black.
