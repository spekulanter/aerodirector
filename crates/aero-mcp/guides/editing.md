# Editing with edit_film

Send all steps of one idea in one call. Either every step happens (one undo) or none; the reply names the failing step. Times are seconds, clips are `c5`, shots `S3-07`. Steps run in order and each sees the result of the ones before.

| do | needs | optional |
|---|---|---|
| add | shot | position (1 = first; default last), seconds, from (seconds into the shot), percent, ramp, motion, transition, transition_seconds |
| delete | clip (also a title) | |
| move | clip, position | |
| replace | clip, shot | from |
| trim | clip, seconds (new length) | edge: end (default) or start |
| split | clip, at (film time) | |
| speed | clip, percent (25 to 800) | ramp: none, speed_up, slow_down |
| motion | clip, motion: none, push_in, pull_out, drift_left, drift_right, drift_up, drift_down | |
| transition | clip (the one that comes in), transition | transition_seconds, 0 = hard cut |
| look | look | clip (without it the whole film), look_strength 0 to 100 for the film |
| adjust | any of exposure, contrast, highlights, shadows, temperature, tint, saturation, vibrance (-100 to 100) | clip (without it the whole film) |
| finish | any of grain, vignette, look_strength (0 to 100), bars: none, wide, cinema, fade_in, fade_out (seconds) | |
| title | text | clip (change this title), at, seconds, subtitle, style, place |
| music | file from list_music, or "none" | volume_db, start (seconds into the track) |

Transitions: fade, dissolve, fadeblack, fadewhite, smoothleft, smoothright, slideleft, slideright, slideup, slidedown, wipeleft, wiperight, wipeup, wipedown, circleopen, circleclose, radial, zoomin, pixelize. Most cuts are hard cuts; use at most two kinds in one film. Dissolve and fade suit calm films, smoothleft/right suit sideways moves, zoomin suits energy.

Looks: none, natural_pop, warm_cinematic, golden_hour, cool_teal, moody, faded, vivid, black_white.
Title styles: cinematic, elegant, bold, caption. Places: center, lower_left, lower_center, upper_left.

Rules of the film:
- Trimming, deleting and adding shift everything after it, so cuts leave the beat. Rebuild with `make_film` and `shots` when the music matters.
- Slow motion needs enough frames: footage at 30 fps in a 30 fps film cannot go below 100. 60 fps footage can go to 50.
- A ramp keeps the clip's length and average speed: at 200 percent it runs from 100 to 300.
- `motion` is a slow digital move for shots where the camera stands still.
- Clips the person changed are protected. You cannot change them; say so instead of working around it.

`expect` guards the result: `{"seconds": [28, 32], "clips": 9}`. With `dry_run` nothing changes and you see what would.
