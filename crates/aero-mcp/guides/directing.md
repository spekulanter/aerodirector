# Directing a short drone film

One flight or one day becomes one 16:9 film. Two things decide whether it is good: which shots you leave out, and whether the order feels like a journey.

## Look before you choose
1. `look_at_footage` shows one picture per shot. Page through until you have seen everything worth seeing; the first page has the best shot of every video.
2. For shots you may use, call `look_at_footage` again with their ids: several frames show where the camera goes and whether something ugly enters the picture.
3. Save your judgement with `note_shots`. Notes stay in the project, so later films start from them. Give a `moment` to every shot that has one: the second into the shot where its subject is nearest, the car passes, the jump is highest. `make_film` and a new clip then end right after it.

Rating: 5 must be in the film, 4 strong, 3 usable, 2 only if needed, 1 leave out.
Judge light, a clear subject, depth (foreground and background), a move with a purpose. Technical `quality` only tells sharpness, exposure and steadiness, never beauty.
Leave out: take-off and landing, the pilot, shadows of the drone, aimless turning, dirty or empty frames, a second take of the same view.

Roles: `opening` sets the scene (calm, wide or mysterious), `build` carries forward, `hero` is the best moment and goes on the peak of the music, `detail` is a short look at one thing, `closing` lets go (pull-out, rising, last light), `skip` never use.

## An idea first
Before you call `make_film`, finish this sentence for yourself: "This film shows ... by ...". A film of good shots in a row is a slide show; one idea makes it a film. Take the one the footage offers:
- **From detail to whole**: textures, water, a roof, tracks, all close and quick; then the picture that shows where we are.
- **One day**: first light to last light, colours grow warmer, the end is still.
- **A road**: everything moves the same way, each cut goes further, until something stops us.
- **The thing itself**: the tower, the lake, the house is only hinted at three times, then we see it.
- **Two worlds**: still and wild, old and new, above and below take turns, faster and faster, and meet in the last shot.
- **A circle**: the last picture is the first one, in another light or from higher up.
- **People**: they are small in a large land, then near, then small again.

Then give the film three set pieces, not more: places where the edit itself does something. Good ones: a run of 4 to 6 details of one or two beats before the high point; a long flight that races and slows down on the subject (`ramp` dip); a breath and a drop; a beatzoom on the strongest beat; a portal into the next place; one picture held twice as long as anything else. Everything between them stays simple, or nothing stands out.

## Rhythm: never equal shots
Nearly equal lengths are the surest way to bore people, and `check_film` measures it. Think in phrases, as music does: long, short, short, longer. Before the high point shots get shorter and shorter; on it the best one stays. A calm film varies from 3 to 9 seconds, a lively one from half a second to 6. `make_film` does this by itself when you leave out `seconds` of the shots; give a length only to a shot that needs one, for example the hero.

Fast is only fast next to slow. Every 10 to 15 seconds of a lively film hold one calm shot for 3 to 5 seconds at normal speed, with a quiet camera, and let the runs of short and sped-up shots stand around it. Never make the picture shake or jump for effect.

Mountains, water and wide land ask for the opposite: few shots of 8 to 15 seconds, each a different height or direction, joined by `zoompunch` between two wide views and by a dissolve when the place changes. Begin near people or a building and pull away until the land opens; let one departure race and slow down; end small and quiet and go to black.

## Order
- Go from one idea to the next: far to near, low to high, morning to evening, road to destination.
- Neighbours should differ in size or subject, but the direction of movement may continue.
- Do not show the same place from the same height twice.
- Keep people only when the film is about them.

## Decide first: does it flow or does it hit?
Look at the footage and choose one. Mixing both makes a film without character.

**It flows** (nature, water, sunset, memories): neighbours are alike in light and colour, movement goes on across the cut, shots are 4 to 8 seconds, dissolves are fine, the edit itself is silent (`accents` none).

**It hits** (city, cars, sport, many different places): what a professional showreel does, measured:
- Mostly hard cuts. The power comes from what stands next to each other. A showreel has no transition effect at all; other lively films have one kind of their own, on strong beats only (beatzoom, portal, whips).
- One shot is one bar of the music, about 2.5 seconds; now and then two beats or two bars. The important cuts are on the first beat of a bar.
- Neighbours are opposites: night then snow, fire then ice, inside then summit, fast then still. `look_at_footage` says `light` for this ("dark", "bright, cold"). Never two of the same place in a row, except on purpose near the end.
- The shot is already moving when it comes in and still moving when it goes; cut away before the move ends. A shot that gets faster (`ramp` speed_up) leads into the cut.
- After three or four fast shots give one calm wide shot, or nothing feels fast any more.

**It flies** (FPV, a drone low and fast over land, cars, water), also measured on a professional film:
- One single flight of up to fifteen seconds opens it, calm music, the name over it. The film does not hurry to begin.
- Half a second of black, and the first cut falls exactly on the drop.
- From there one shot per bar, hard cuts only, for half a minute; later two bars, and three long flights at the end when the music has calmed down. The last of them is over the place of the first one.
- The subject is small when a shot begins, and the cut comes when it is nearest. Do not wait until it has gone.
- Once in the film one shot jumps ahead in itself, three or four times on beats.
- Warm orange against teal, the same in every shot. Template fpv does all of this; give it `moment` in the notes and it will cut there.

## The theme decides everything together
Cut, colours, letters, sounds and music come from one world. Name the theme from what you saw, write it into the notes of the shots (the music is chosen by them), and take all of it from one line. They are starting points, not rules: the footage may ask for a mix.
- **Sport, races, cars, FPV**: hits or flies. Templates fpv, energia, speed-ramp, showreel. Ramps that slow down on the jump or the overtaking, then away again. Title font poster, `accents` full. Music fpv-drop, sportova, phonk, drum-and-bass, basova, trailerova, melodicke-techno.
- **City, downtown, buildings**: hits by day, glides at night. Templates mesto-a-stavby, do-rytmu, negativ, speed-ramp. Straight lines, views from above, lights and traffic. Title font modern, `accents` soft or full. Music nocne-mesto, moderna, hip-hop, jazz, melodicke-techno, afro-house, lofi.
- **Mountains, water, woods**: flows. Templates velke-vyhlady, pokojna-krajina, odhalenie, nad-oblakmi, zlata-hodina. Title font light, `accents` none or soft. Music filmova, severska, moderna-klasika, ambientna, downtempo.
- **Villages, fields, old places**: flows, with a few lively moments. Templates cestovatelsky-dennik, velke-vyhlady, zlata-hodina. Title font classic. Music hory-a-dedina, keltska, americana, pokojna-priroda.
- **Holidays and trips**: light and lively. Templates letny-den, cestovatelsky-dennik, miniaturny-svet. Title font handwriting. Music letna, indie, latino, reggae, melodicky-house.
- **Family and celebrations**: warm, people stay longer in the picture. Templates spomienky, album, letny-den. Title font script or festive. Music dojemna, valcik, hrava, balkan, funk.

## A story, also without people
1. Open with a question: something dark, half hidden or close, quiet music, one bar. Not the best picture.
2. The first drop answers it: the music comes in with the brightest or strongest shot (`breath` on that clip).
3. Travel: each shot goes somewhere new. Let a motif come back two or three times (the tower, the river, the road); it ties the film together.
4. Breathe before the high point, then the best shots.
5. Come home: a long, wide, slow picture of the place where the film began, best in another light, with the name over it (`sign_off`). It may be three or four times as long as the others.

## Names and marks in the picture
When the film is about a place, a trip, a building or a piece of land, moving graphics tell more than a title: a label on the house, a route over the valley, the outline of a plot. Read guide "graphics" before the first one. A film about light and mood needs none.

## Length
15 to 30 s is a teaser, 45 to 75 s a short film, 90 to 150 s only with really varied footage. A shorter film of strong shots beats a longer one. On average one shot per 4 to 5 s for calm films, per 2 to 3 s for energetic ones.

## Speak the person's language
Titles are in the person's language, short, a place or a feeling: two to four words. No emoji. A title needs a calm, even part of the picture behind it: sky, water, a field. If the first shot is busy, put the title on the next calm one (`edit_film` title with `at`). `title_decor` of `make_film` draws something around the name; guide "editing" says which suits what. The template has one when it suits it. Say in plain words what you made and ask nothing you can find out by looking.
