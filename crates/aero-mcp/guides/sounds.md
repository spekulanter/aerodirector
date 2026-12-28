# Sounds

Drones record no sound, so every shot is silent. A few well placed sounds under the music make a film feel real: water, wind in the trees, a passing car, birds, bells, a train, fireworks. Too many make it a cartoon: one ambience per place and only what is clearly seen.

1. `get_project` for the clips and what already sounds (`sounds`), then look at the film in parts of about seven seconds: `look_at_film {"from":0,"to":7,"pictures":28}`. Every picture carries its second.
2. Note what makes a sound, how big it is in the picture and the second it is nearest or happens. For a car that is when it is nearest to the camera, for fireworks the flash.
3. `suggest_sounds` shows the person the list. `make_sounds` makes them at once; only when the person asked for these sounds.

A sound has a `tied`:
- `moment`: one event at `at`. It stays with that picture when clips are moved, trimmed or slowed down. One event is one sound: three cars are three sounds, because each has its own moment. Give it time to come and go: 6 to 10 seconds for a car that passes, 3 to 5 for a splash or a bang. The app finds the loudest part of the sound and puts it on `at`.
- `shot`: the air of the whole shot at `at`, such as wind or surf. It is heard as long as the film shows any of that shot. Give shots of the same place one ambience.
- `film`: from `at` to the end, whatever the picture shows, for a rumble or wind under a whole film.

Whooshes, risers and hits on cuts are not made here: they are `accent` and `breath` of `edit_film`, always there and free.

`description` is English and concrete: "single small car passing by on a quiet village road, heard from 40 metres above, soft tyre noise, comes from the left and fades away". Say how far it is: a drone is high up, so sounds are distant and soft. No music, no speech.

Volume 0 is the usual level: events clearly audible under the music, ambience just there. Something small and far away gets -6 to -10. Under a loud event the music goes down by itself (`duck_db`).

You see pictures and do not hear anything. Do not guess: what cannot be seen has no sound of its own.
