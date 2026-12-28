# Music

`list_music` gives the tracks of the person's library with tempo, length and the high point. `make_film` takes `music`:
- `auto` (default): the library track whose tempo suits the template; without a library, composed music.
- a file name from `list_music`: the film starts at the bar that puts the high point of the track on the hero shot, and every cut falls on a beat.
- `compose`: made for this film by the built-in synthesiser. Simple pads, plucks and bells; use it when the person has no fitting track.
- `none`: silent film.

`compose_music` lets you write your own score. Positions and lengths are in eighth notes, 8 in a bar. Give it a quiet start, add bass and plucks in the build, a melody at the peak, and let the pad ring out at the end. Then use the returned name as `music`.

`make_music` has a real-sounding track made by the music AI the person chose. Use it only when they ask for new or AI music. Describe mood, instruments, an exact tempo and what happens when: a quiet start, the build, the second of the high point, a ringing end; no vocals. Order a few seconds more than the film. It takes about two minutes: `wait` for the job, call `list_music` to see where the high point really is, then make or adjust the film so that the hero shot starts there.

Calm landscapes 65 to 85 bpm, travel 95 to 115, energy 120 to 140. Quiet music feels bigger than loud music under slow pictures.
