# Moving graphics

Drawn marks, arrows, paths and numbers that arrive with a small animation, stay and leave again. Those that mark something stay on their place in the picture while the drone flies.

Place one in three steps:
1. `look_at_film {"from": 12, "to": 13, "pictures": 1, "grid": true}` shows the picture at 12 s with lines at every tenth. The numbers are percent from the left and from the top.
2. `edit_film` with `{"do": "graphic", "kind": "label", "text": "Kostol", "at": 12, "seconds": 4, "x": 46, "y": 38}`. `at` is when it comes; `x` and `y` are where the thing is in that very picture. The app follows it from there.
3. Look at that part again, three pictures from start to end. If the mark slid away, choose a place with more detail (a corner of a roof, not water, sky or a field) or a shorter time.

| kind | marks | needs |
|---|---|---|
| label | a dot with a line to a name | text, x and y; subtitle; two `points` say where the dot and the name are |
| pin | a map pin that drops down | x and y; text |
| beacon | rings that spread, quiet | x and y; text |
| bubble | a speech bubble | text, x and y |
| arrow | a drawn arrow | x and y of the target; text; two `points` for target and start |
| circle | a circle drawn by hand | x and y, reach; text |
| target | corners that close in | x and y, reach; text |
| box | a frame around something | `points`: two opposite corners; text |
| spotlight | everything else goes dark | x and y, reach |
| route | a path that draws itself | `points`: 2 to 12 along the way; text at the end |
| area | outline of land with a light fill | `points`: 3 to 12 corners in order; text, subtitle |
| distance | a measure between two places | `points`: two; text such as "350 m" |
| height | a measure from the ground up, the number rises | `points`: ground, then top; text such as "120 m" |
| bar | a strip with a name in the lower corner | text; subtitle |
| counter | a big number that counts up | text such as "1 250 m"; subtitle |
| viewfinder | the picture through a recording camera | text, subtitle |
| frame | a thin frame along the edges with a name | text |
| confetti | paper for a celebration | |
| progress | a thin line that fills while the film plays | |

Optional for all: seconds, color (white, gold, coral, sky, mint, red), size (50 to 250), style and font as for titles. `reach` is the size of a circle, target or spotlight in percent of the width of the picture. `tied: "screen"` leaves a mark where it stands instead of following the picture. `graphic` with its number changes one, `delete` with `graphic` takes it away.

When they help:
- A film about a place somebody should recognise: a label for the house, the church, the hill. One or two, in calm shots that last at least 4 seconds.
- A trip: a route over a wide view once, a pin where it ends, a bar with the name of every new place.
- Building and land: area with its size, distance, height, box around what is new.
- A teaser: a counter with height or distance on a beat, viewfinder for the first second or two.
- A celebration: confetti once, at the best moment.

When they do not: calm nature films, sunsets and memories are better without any. Never more than one at a time, none over a title, no more than one for every ten seconds, and one colour for the whole film. Leave out names, sizes, distances and heights nobody told you: you see a house, not whose it is or how high the drone flies. Ask or leave the graphic out.
