# Templates

A template decides acts, shot lengths in beats, transitions, colours, finish and the title style. Choose by what the footage feels like, not by its place on the list. `make_film` takes an id in `template`, or a whole template in `own_template`. `save_template` keeps one for later.

Bundled:
{{templates}}

## Writing your own
Start from this and change it. Every field is checked; the error says what is wrong.
```json
{{example}}
```
- `tempo` and `mood` (epic, calm, warm, dark, bright) choose or compose the music.
- `max_motion`: fastest movement that suits the film, 1400 very calm, 2800 lively, 6500 fast.
- `in_order`: keep the order of filming.
- Acts: `share` in percent, together 100. `beats` are usual shot lengths (4 beats = one bar): an average of 13 and more holds wide views for 5 to 16 seconds, 6 and more makes a calm act, about 4 a usual one, 2 a fast one. Around them the app makes phrases of long and short shots. Optional `rhythm`: auto (by the place in the film), open, breathe, build (faster and faster), burst (one long, then a run of short ones), close, or steady (lengths straight from `beats`). `roles` and `moves` say what fits. `hard_cuts` is the percentage of cuts without a transition. `speeds` are playback speeds to try, best first. Optional: `ramp` (speed_up, slow_down, dip, surge, freeze) for clips that have the frames for it (dip needs speeds of 250 or more with 30 fps footage), and `effect` (names in guide "editing") for every clip of the act, or with `effect_once` only for its first. One act may have `peak`: its first shot lands on the high point of the music.
- `contrast`: 0 puts like next to like and flows, 100 jumps from night to snow and hits; 35 is usual. `ring`: end at the place where the film began.
- `accents`: none, soft (the high point and moving transitions) or full (also fast hard cuts). An act with `breath` starts with a drop after a bar of muffled music; it needs accents. An act may start with `light` dark or bright, and `lean` tilts the horizon of some moving shots like a racing drone.
- Also optional in an act: `one_shot` (the whole act is one flight without a cut; the longest beautiful flight of the footage), `black_ms` (the picture is black for so long before its first cut, 400 to 800, with `breath` and a strong high point), `jump_cut` (one longer shot jumps ahead in itself on beats; only when the app chooses the shots, otherwise use the step `jump`).
- Optional in an act: `phrases`, runs of exact shot lengths in beats that follow each other as written, for example [[16, 4, 4, 12], [24, 8]]; then `rhythm` has nothing to say. Where a transition is written more than once in `transitions`, the numbers are shares: ["dissolve", "dissolve", "dissolve", "zoompunch"] gives one zoompunch for three dissolves. For the whole film `blend_ms`: how long a dissolve lasts, otherwise one beat.
- `title`: `style`, `position` and `animation` of the name, and optional `decor` for something drawn around it (lines, frame, ridge, stamp, calendar, diary, tag; guide "editing"), which brings letters and a place of its own.
- `flights`: shots a minute that race through long footage and slow down in the middle, 0 to 20; 2 to 4 are plenty.
- `rests`: calm shots a minute, 0 to 20, at normal speed and at least three seconds long, between the fast ones; a fast film needs 4 to 6, or it only rushes.
- `ramp_into_peak` speeds up through the last shot before the peak. `still_motion` gives standing shots a slow digital move.
