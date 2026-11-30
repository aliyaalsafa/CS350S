# Number fixes for the 40-slide deck

Checked on November 30, 2026 against the export `Privacy-Preserving Navigation — CS 350S.pptx-1.pdf`
(40 pages). Page numbers below are pages of that export, not the numbers printed on the
slides. Every figure was re-read from the result files; see [numbers.md](numbers.md).

## Replace these three slides

Import [number-fixes.pptx](number-fixes.pptx) (File → Import slides, keep original theme)
and swap each slide in.

| Page | Slide | What was wrong | Replacement |
| --- | --- | --- | --- |
| 24 | Live traffic: within 1% of an all-knowing driver | The title reads as an average, but 1.007 is the median. The mean is 1.062. Only the first card said "median". | Slide 1. Same three cards, each showing its median and its mean (1.062, 1.225, 1.000). |
| 28 | When is PIR worth it? | An extrapolation of the roads hint alone, giving "≈ 16×". With both hints and the highway file, sized by `agniv/usa/sizes.js`, the lines meet at about 6 million intersections: a quarter of the country, about 30× the Bay Area map. | Slide 2. Map, SimplePIR and two-server PIR from 94 thousand intersections to the whole country, with the Bay Area's measured points. |
| 38 | Limitations | Unfinished, and "traffic updates are public, leaking data" reads as if client locations leak. Hint patches publish the traffic data, not where clients are. | Slide 3. Five limitations, each with its size and what would fix it. |

## Edit this text in place

| Page | Slide | Change | Why |
| --- | --- | --- | --- |
| 17 | Evaluation setup | "incidents + rush hour derived from DOT data" → "placed jams + a rush-hour model · no real feed" | Nothing in the repository uses DOT data. `eval/traffic_model.js` says "Synthetic: no real traffic data". Keep the old text only if a teammate has a DOT-derived source. |
| 23 | Access lists: 98.4% coverage at K = 16 | Caption "trips routed · same server view" → "trips routed · same server view · evaluated on the map, not yet in the protocol" | Access lists are not in `protocol/` or the demo. |
| 30 | Leak 1: the drive's duration | Title → "The leak: the drive's duration" | There is no "Leak 2" slide. |
| 33 | A cross-country trip needs the same K | "coast-to-coast trips, on the nearest-cells rule" → "trips of 1,000 to 4,000 km, on the nearest-cells rule" | The trips are 1,000 to 4,000 km in a straight line, not coast to coast. |
| 39 | Future Work | Delete "62,500 tiles · ~200–300 per trip", or prefix it with "planned:" | No file in the repository produces these numbers. |

Optional, page 25 (Rush hour): add "1.005 is within noise of 1.000" to the caption. The
95% interval for two private cells is 0.994 to 1.017.

## Checked and correct

Pages 12, 13, 14, 21, 22, 26, 27, 31, 32, 34, 35, 36, 37 and 40 match the result files.
Page 25's numbers are right and are labelled as means. Pages 19 and 20 (embedding
details such as "4,384 segments" and "311–609 nodes") were not checked against a file.

One thing to keep straight when speaking: page 24 shows medians and page 25 shows means.
