# Ready-made openings and closings

Up to forty-three videos, 60 frames per second, HEVC with AAC sound. They belong to AeroDirector but are no part of the
program: people choose in the installer or in the Studio which ones they want, and the program fetches them.

- `<id>-2k.mp4` here is 2560x1440. The tests use these, and an opening without a bigger file is offered in this size.
- `<id>-4k.mp4` is 3840x2160 and too big for the repository. It exists only in the release `intra` on GitHub, a
  pre-release, so it is never offered as a new version of the program.
- The closings `zobjektivu`, `kufrik`, `pristatie` and `dozapadu` exist only in 4K, so nothing of them is here. One
  that is named in `catalogue.rs` and has no entry in `files.json` is not made yet and is shown to nobody.
- `files.json` is what the program knows: size and SHA-256 of every file. `python scripts/intros.py <folder with the
  4K files>` writes it, together with what the installer says beside each drone. `--publish <folder>` makes copies with
  the names they need in the release. A changed video gets a new name there; the old one stays for older programs.
- An installer with those copies beside it in a folder `intra` hands them over, so nothing has to be fetched.
- Only the biggest file of an opening is offered. It suits films of every size.

`suciastky`, `stavebnica`, `rontgen`, `vrstvy`,
`skladacka` and the two `roztiahnutie` last 8 s, the others 6.5 s.
The five `dovnutra` last 11.8 s, `makro3` 19.9 s, `makro3b` 31 s and the other two `makro` 31.3 s. Their last 1.4 s are a tail: the camera flies through the lens of the drone,
and the film's first shot appears in its hole (transition `lens`, `into_film` in `catalogue.rs`). The size of the
hole in every frame and the formula of the transition belong together.
The closings with a number or a name of a drone last 7.6 to 8.4 s. `zobjektivu` begins with the same flight backwards, 1.4 s:
the film's last shot gets small in the hole (transition `lensclose`), so it does not begin in black.

- The drone is a generated product picture of a small white folding drone, seen from six sides. It
  carries no logo and is no maker's picture. Propellers, light, trails and camera moves are
  rendered on top of it.
- Those of 8 s and longer are different: the whole drone is a 3D model made for these videos, outside and
  inside, after official dimensions and published photographs: a DJI Mini 3 in `suciastky`,
  `stavebnica`, `rontgen`, `makro3`, `makro3b` and `dovnutra3`, a Mini 4 Pro in `vrstvy` and `dovnutra4`, a Mini 5 Pro in
  `skladacka` and `dovnutra5`, a FIMI X8 Mini V2 in those that end with `8mini` and a FIMI X8 SE
  in those that end with `8se`. The closings follow the same endings: 3, 4, 5, `8mini`, `8se`. The inside of the FIMI drones is imagined, no photographs of it were
  found. Nothing was taken from another model, and they carry no logo or name of a maker. Rendered in Blender (Cycles).
- Music and sounds were generated for these videos with GPT's Sound skill and mixed to the moments of the
  picture. Every opening has its own music; its loudness is about -17 LUFS and it ends in silence. In the
  `dovnutra` and `makro` the music stops when the camera passes the lens, because the film's music begins there.
- `aero_studio::intros()` names them and turns a copy into the frame rate of the film that uses it.
- Nothing is written in them, so they suit every film. The name of the film stands over its first shot.
- The small previews of the interface are in `apps/desktop/ui/public/intros`.

People add their own in the Studio (tab Intro); those live in the app's data folder with a list
beside them (`own_intros.rs`) and never here.

A new built-in one needs its 4K file, `<id>.mp4` with `<id>-0.jpg` to `<id>-3.jpg` there, a line in
`crates/aero-studio/src/catalogue.rs`, `scripts/intros.py`, and its file in the release before the program that knows
it. It should begin and end in black (one that flies through the lens only at its other end), and the drone is whole again at the end: the owner wants no opening that leaves it
in parts.
