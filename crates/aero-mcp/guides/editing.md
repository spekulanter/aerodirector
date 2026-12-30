# Editing with edit_film

Send all steps of one idea in one call. Either every step happens (one undo) or none; the reply names the failing step. Times are seconds, clips are `c5`, shots `S3-07`. Steps run in order and each sees the result of the ones before.

| do | needs | optional |
|---|---|---|
| add | shot | position (1 = first; default last), seconds, from (seconds into the shot), percent, ramp, motion, effect, transition, transition_seconds |
| delete | clip (also a title) | |
| move | clip, position | |
| replace | clip, shot | from, percent, ramp, curve; without them the new shot plays at normal speed |
| trim | clip, seconds (new length) | edge: end (default) or start |
| split | clip, at (film time) | |
| speed | clip, percent (25 to 800) | ramp: none, speed_up, slow_down, dip, surge, freeze; or curve: 3 to 9 numbers |
| motion | clip, motion: none, push_in, pull_out, drift_left, drift_right, drift_up, drift_down, snap_in, roll_left, roll_right | |
| effect | clip, effect: none, miniature, dream, sunlight | |
| transition | clip (the one that comes in), transition | transition_seconds, 0 = hard cut |
| look | look | clip (without it the whole film), look_strength 0 to 100 for the film |
| adjust | any of exposure, contrast, highlights, shadows, temperature, tint, saturation, vibrance (-100 to 100) | clip (without it the whole film) |
| finish | any of grain, vignette, look_strength (0 to 100), bars: none, wide, cinema, fade_in, fade_out (seconds) | |
| title | text | clip (change this title), at, seconds, subtitle, style, place, animation, font, size (50 to 250 percent), color |
| music | file from list_music, or "none" | volume_db, start (seconds into the track), fade_in, fade_out |
| music_part | at, file from list_music or "none" for silence | seconds (without it to the next cut), start (seconds into the track), blend (default 0.3) |
| music_volume | at, volume_db (added to the level of the music, 0 is as it was) | seconds (without it to the end), blend (default 0.5) |
| music_muffle | at, seconds | muffled: false lets the music out again |
| music_plain | takes away all parts, levels and fades of the music | |
| sound | file from list_sounds and at; or sound (its number) to change it | tied: moment, shot, film; name, seconds, volume_db, side (-100 left to 100), duck_db (music quieter under it), fade_in, fade_out |
| accent | clip (the one that comes in), accent: whoosh, swish, riser, reverse, drop, impact, boom, shimmer, glitch, none | volume_db, seconds (a riser of this length) |
| breath | clip (the one with the drop) | seconds (default one bar of the music) |
| graphic | kind, at and what the kind needs; or graphic (its number) to change it | see guide "graphics" |

`delete` with `sound` takes a sound away, with `graphic` a graphic. Guides "music", "sounds" and "graphics" say how to use these well.

A ready-made opening or closing is not a step: call `set_intro`, or give `intro` and `outro` to `make_film`. Their videos are fetched by the person; when one is not on this computer the answer says so: choose another or tell the person to fetch it in the Studio, under Intro. Openings: svetlo (light sweeps over the drone and it lights up), nalet (it flies at the camera), objektiv (zoom into the lens, shutter click), start (propellers spin up, take-off from above), prelet (it races past and leaves a trail of light), suciastky (the drone bursts into all its parts, they float in slow motion and snap together again), stavebnica (its parts lie in order on a dark table, rise and build it), rontgen (a line of light turns the shell to glass and shows the inside), vrstvy (it opens into layers above each other that fall back in rhythm), skladacka (parts circle round the lens and become the drone), roztiahnutie8mini and roztiahnutie8se (the drone is pulled apart along its length, hangs in slow motion and is squeezed together again), dovnutra3, dovnutra4, dovnutra5, dovnutra8mini and dovnutra8se (the longest but one, 10.4 s: the folded drone swings its arms out, comes apart, is whole again, and the camera flies into its lens, where the first shot of the film appears; give it a wide, calm first shot, and leave the `lens` transition of that shot as it is), makro3 (18.5 s, the richest: the drone bursts apart, and while it closes the camera flies millimetres above its parts, along a propeller blade, into the motor, round the arm, between the chips and over the back to the camera, leaps back to the whole drone and dives into the lens like dovnutra; only for a film of a minute or more, or when the person asks for it). Those from suciastky on are the most striking and show a real model: suciastky, stavebnica, rontgen and makro3 a DJI Mini 3, vrstvy a Mini 4 Pro, skladacka a Mini 5 Pro, dovnutra the one of its number, those with 8mini a red FIMI X8 Mini, those with 8se a white FIMI X8 SE; take the one the film was shot with when you know it. Closings: odlet (it flies away), zotmenie (propellers stop, lights go out). Nothing is written in them, so the name of the film stands over its first shot; put a title over an opening only when the person asks for one. They have their own sound, last 6.5, 8, 10.4 or 18.5 s on top of the wanted length and are ordinary clips afterwards: trim or delete them. Use them when the person asks for an intro. Ones the person added are listed by `get_project` as `own_intros`; use their id the same way.

Transitions: fade, dissolve, fadeblack, fadewhite, smoothleft, smoothright, slideleft, slideright, slideup, slidedown, wipeleft, wiperight, wipeup, wipedown, circleopen, circleclose, radial, zoomin, pixelize, whipleft, whipright, whipup, whipdown, zoomthrough, spin, blur, lightleak, glitch, beatzoom, portal, zoomblend, zoompunch, lens. Most cuts are hard cuts; use at most two kinds in one film. Dissolve and fade suit calm films, smoothleft/right suit sideways moves, the whips (the camera is thrown into the next shot), zoomthrough and spin have motion blur and suit energy: 0.3 to 0.6 seconds, and let a whip follow the movement of the shot. zoompunch is the quick one: four frames of a violent zoom, a hard cut and the next picture stands still at once (0.3 to 0.4 seconds). It joins two wide, calm views better than anything else and is as good on a beat. beatzoom rushes into the picture and the next one lands with a small bounce, made for a strong beat (0.5 to 0.7). portal flies into the middle of the picture, where the next one is already waiting, for a change of place (0.6 to 1). zoomblend is a dissolve that keeps moving forward, for calm films (0.6 to 1). lightleak suits sun and travel (0.7 to 1 second), blur memories, glitch a hard beat (0.3 to 0.4).

Effects of a clip: miniature (tilt-shift, the land looks like a model) for views from above, best at 200 to 400 percent; dream (soft glow) for memories; sunlight (sun in the corner of the lens) for bright shots. They are spice: a few clips, not the whole film, unless the film is about it.

Accents are the sounds of the edit itself; they stay on their cut when the film changes. whoosh for whips and spins, swish for zooms and fast hard cuts, shimmer for light and titles, glitch for glitches, impact for a hard hit, boom for a soft deep one, reverse (a cymbal played backwards) or riser to lead into a cut, drop when the ground falls away. A sound needs a reason in the picture or in the music: three to six in a minute, none in a calm film. `breath` is the strongest trick of all: the bar before a drop the music goes behind a wall, something rises, and on the cut everything is back at once. Once or twice in a film, before its best moment; the cut has to be hard and the music strong after it.

Looks: none, natural_pop, warm_cinematic, golden_hour, cool_teal, moody, faded, vivid, black_white.
Title styles: cinematic, elegant, bold, caption. Places: center, lower_left, lower_center, upper_left.
Title animations: own (quiet, belongs to the style), typing (as if typed; places, dates), letters and words (one after the other, soft), rise (from behind an invisible edge), focus (blurred to sharp; drama), slam (lands large to small; on a beat), wipe (uncovered from the left). One kind per film is enough.
Title fonts: own (belongs to the style; take it when nothing asks for more), script (a neat hand: family, travel diary), handwriting (light and loose: summer, children), festive (weddings, celebrations), typewriter (places, dates, documentary), poster (sport, action), modern (cities, technology), heavy (one loud word), light (quiet landscapes), classic (history, castles). Choose by what the film is about, one font for all its titles. Colours: white, gold, coral, sky, mint, red; white reads best, a colour only for the name of the film. Raise `size` when a name is hard to read over the picture.
The day of filming: `filmed` of a video in the first page of `look_at_footage`. Write it the way the person's language does, as the subtitle under the name or as a small caption with typing. Only when they ask for it or when the film is about one day, a trip or a celebration.

Rules of the film:
- A transition begins on its cut and the new picture takes over about half way (beatzoom and zoompunch after 40 percent, portal after 60). To land on a beat, cut that much before it; `make_film` does.
- Trimming, deleting and adding shift everything after it, so cuts leave the beat. Rebuild with `make_film` and `shots` when the music matters.
- Slow motion needs enough frames: footage at 30 fps in a 30 fps film cannot go below 100. 60 fps footage can go to 50.
- Another `percent` keeps the clip's length and start, so a faster clip needs more of its video: 5 s at 220 percent use 11 s. When too little is left, `replace` it with an earlier `from` and that `percent`, or `trim` it first.
- A ramp keeps the clip's length and average speed: at 200 percent speed_up runs from 100 to 300. dip is the classic speed ramp (fast, slow on the subject, fast): at 250 percent it runs 400, 100, 400. surge is its opposite. freeze plays the clip and holds its last picture for the final third.
- `curve` is a speed ramp of your own: numbers from the start of the clip to its end, 100 where it is fastest. `[100, 100, 15, 15, 100]` races in, floats over the subject in the middle and races out. Put the slow part where the subject is best. The clip keeps its length and average speed, so set a high `percent` (200 to 400) as well, or the slow part has too few pictures and jerks.
- `motion` is a digital move for shots where the camera stands still. snap_in is a sudden zoom at the start, for a beat; the rolls tilt the horizon slowly.
- Clips the person changed are protected. You cannot change them; say so instead of working around it.

`expect` guards the result: `{"seconds": [28, 32], "clips": 9}`. With `dry_run` nothing changes and you see what would.
