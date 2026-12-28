# Directing a short drone film

One flight or one day becomes one 16:9 film. Two things decide whether it is good: which shots you leave out, and whether the order feels like a journey.

## Look before you choose
1. `look_at_footage` shows one picture per shot. Page through until you have seen everything worth seeing; the first page has the best shot of every video.
2. For shots you may use, call `look_at_footage` again with their ids: several frames show where the camera goes and whether something ugly enters the picture.
3. Save your judgement with `note_shots`. Notes stay in the project, so later films start from them.

Rating: 5 must be in the film, 4 strong, 3 usable, 2 only if needed, 1 leave out.
Judge light, a clear subject, depth (foreground and background), a move with a purpose. Technical `quality` only tells sharpness, exposure and steadiness, never beauty.
Leave out: take-off and landing, the pilot, shadows of the drone, aimless turning, dirty or empty frames, a second take of the same view.

Roles: `opening` sets the scene (calm, wide or mysterious), `build` carries forward, `hero` is the best moment and goes on the peak of the music, `detail` is a short look at one thing, `closing` lets go (pull-out, rising, last light), `skip` never use.

## Order
- Go from one idea to the next: far to near, low to high, morning to evening, road to destination.
- Neighbours should differ in size or subject, but the direction of movement may continue.
- Do not show the same place from the same height twice.
- Keep people only when the film is about them.

## Length
15 to 30 s is a teaser, 45 to 75 s a short film, 90 to 150 s only with really varied footage. A shorter film of strong shots beats a longer one. About one shot per 3 to 5 s for calm films, 1 to 2 s for energetic ones.

## Speak the person's language
Titles are in the person's language, short, a place or a feeling: two to four words. No emoji. A title needs a calm, even part of the picture behind it: sky, water, a field. If the first shot is busy, put the title on the next calm one (`edit_film` title with `at`). Say in plain words what you made and ask nothing you can find out by looking.
