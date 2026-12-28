# Music

`list_music` gives the tracks of the person's library with tempo, length and the high point. `make_film` takes `music`:
- `auto` (default): the library track whose tempo suits the template; without a library, composed music.
- a file name from `list_music`: the film starts at the bar that puts the high point of the track on the hero shot, and every cut falls on a beat.
- `compose`: made for this film by the built-in synthesiser. Simple pads, plucks and bells; use it when the person has no fitting track.
- `none`: silent film.

`compose_music` lets you write your own score. Positions and lengths are in eighth notes, 8 in a bar. Give it a quiet start, add bass and plucks in the build, a melody at the peak, and let the pad ring out at the end. Then use the returned name as `music`.

Calm landscapes 65 to 85 bpm, travel 95 to 115, energy 120 to 140. Quiet music feels bigger than loud music under slow pictures.
