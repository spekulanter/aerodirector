# Music

`list_music` gives the songs of the person and the tracks made for this film, with tempo, length and the high point. `made_for_other_films` are names only: take one of them when the person asks for it, never by yourself. `make_film` takes `music`:
- `auto` (default): the track from `list_music` whose tempo suits the template; without any, composed music.
- a file name from `list_music`: the film starts at the bar that puts the high point of the track on the hero shot, and every cut falls on a beat.
- `compose`: made for this film by the built-in synthesiser. Simple pads, plucks and bells; use it when the person has no fitting track.
- `none`: silent film.

`compose_music` lets you write your own score. Positions and lengths are in eighth notes, 8 in a bar. Give it a quiet start, add bass and plucks in the build, a melody at the peak, and let the pad ring out at the end. Then use the returned name as `music`.

`make_music` has a real-sounding track made by the music AI the person chose. Use it only when they ask for new or AI music. Describe mood, instruments, an exact tempo and what happens when: a quiet start, the build, the second of the high point, a ringing end; no vocals. Order a few seconds more than the film. It takes about two minutes: `wait` for the job, call `list_music` to see where the high point really is, then make or adjust the film so that the hero shot starts there.

`genre` of `make_music` is a kind of music that suits drone films, with its own instruments and tempo; `brief` then only says what should be special here. Take one when the person names a kind of music, or when you choose the music yourself:
{{genres}}
Genre and template belong together: take a template from the list behind the genre, or a genre whose list has the template. Make the music first and cut the film to it: `make_music` with `peak` at about two thirds, `wait`, then `make_film` with the new file as `music`.

## Music in the course of the film

- Quieter or louder for a while: `{"do":"music_volume","at":20,"seconds":6,"volume_db":-8}`. Changes of 3 dB are felt, 10 dB is half as loud. `blend` is how long the change takes: 0.5 is quick, 2 is soft.
- A pause before the high point: `{"do":"music_part","at":17,"seconds":0.8,"file":"none","blend":0.1}`. The music goes on afterwards as if it had played underneath, so the beat stays. Half a second to one second is enough.
- Another track for a part, or from a point on: `music_part` with `file`. Cut on a beat or a cut of the film, blend 1 to 2 seconds for calm music, 0.1 to 0.3 on a hard beat. Tracks of a different tempo or key only fit after a pause.
- The end: `{"do":"music","fade_out":4}`.
- When ElevenLabs makes the music, write `brief` and `sections` in English and name no bands, artists or songs. It keeps the times: the high point starts on the second you give, so `peak` can be the hero shot of a film that is already cut.
- `make_music` takes `sections` (what happens from second to second) and `like` (another take of a track made earlier).

You do not hear the music. You know its tempo, length and high point; say so when somebody asks how it sounds.

Calm landscapes 65 to 85 bpm, travel 95 to 115, energy 120 to 140. Quiet music feels bigger than loud music under slow pictures.

Before a drop let the music hold its breath: `breath` on the clip that comes with the drop, or `music_muffle` alone for a passage that should sound far away.
