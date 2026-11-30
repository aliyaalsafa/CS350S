# Run sheet: 15 minutes, with the demo in the middle

Written November 30, 2026. Slide pages are pages of the 40-page export; "fix" means the
replacement in [number-fixes.pptx](number-fixes.pptx). Numbers are from [numbers.md](numbers.md).

The course page asks a project to show a problem, related work, a design, its security
properties, an implementation and an evaluation. Each block below is marked with the one
it covers. The class has read CGKS'95 and Prio and heard a SimplePIR author speak, so the
PIR slide can be 30 seconds.

## Timeline

| Time | Block | Slides (export page) | Covers |
| --- | --- | --- | --- |
| 0:00–2:00 | The problem, and why the obvious fixes fall short | 1, 2, 3, 5 | problem, related work |
| 2:00–4:30 | Our idea and design | 6, 8, 11, 13 | design, security properties |
| 4:30–9:00 | Demo | 16 | implementation |
| 9:00–13:00 | What we found | 21, 24 (fix), 27, 34, 31 | evaluation |
| 13:00–15:00 | Limitations and conclusion | 38 (fix), 40 | security properties |

Backup, after the conclusion: 4, 7, 9, 10, 12, 14, 15, 17, 18, 19, 20, 22, 23, 25, 26,
28 (fix), 29, 30, 32, 33, 35, 36, 37, 39.

## One sentence per slide

| Page | Say |
| --- | --- |
| 2 | Asking for directions tells the provider where you start, where you are going, and where you are the whole way. |
| 3 | You could download the whole map and route yourself. Remember this one: it comes back as our baseline. |
| 5 | Prior work fetches routes by PIR, but traffic keeps changing the database, and recomputing routing data for a city takes minutes. |
| 6 | Roads are static, traffic changes, and a few roads matter most. Can those three facts make private navigation cheap? |
| 8 | Two ways to fetch a record privately: two servers that must not collude, or one server and a large one-time hint. |
| 11 | Cut the map into cells, fetch K of them privately plus the public highways, route on the phone, and refresh traffic every 30 seconds. |
| 13 | Because roads and traffic are separate databases, a jam is a patch to one hint row: 0.75 ms against 8.6 s in our benchmark. |
| 21 | Our proposal's idea was embeddings. One vector holds about 40 intersections; our cells hold 200; plain records are smaller. |
| 24 | With a jam on the route, the median drive loses under 1% against a driver who sees all traffic; 18.7% without checks. The means are 6% and 22%. |
| 27 | The honest baseline: for one metro, the map is 2.6 MB and our setup is 21.6 MB. Downloading wins. |
| 34 | For the whole country, two-server PIR needs 30 MB against a 296 MB map, and 393 kB against 585 kB per period in heavy traffic. SimplePIR does not win. |
| 31 | The server still sees how long you drove. With a known origin, a month of the same commute leaves one possible destination, in the server's best case. |
| 38 | What we do not hide or have not built. |
| 40 | Download roads by region, fetch only traffic privately, route on the phone. |

## Demo script, 4.5 minutes

Say first: "Both the server and the client run in this browser. The arithmetic is real;
nothing crosses a network."

| Step | Time | Do | Say |
| --- | --- | --- | --- |
| 1 | 0:40 | Open the preset trip (link 1). | Shaded cells are the 16 the phone fetched, half at each end. The red route uses them and the public highways between. |
| 2 | 0:40 | Drag K down until the route goes, then back to 16. | K is public and never depends on the trip. Too few cells and the trip fails; it never asks for more. |
| 3 | 0:40 | Point at the server's view. Tick "show the client's secret", then untick. | This is all the server gets: one row per query. With the secret shown you see which cells; the server never does. |
| 4 | 0:50 | Click "report slowdown", click the route on a highway. Wait for the next check. | The road turns gold at once on the server. The phone learns it at its next scheduled check, then reroutes. Only a few traffic records were rewritten. |
| 5 | 0:30 | Click "drive". | Each column is 30 seconds: always 8 queries, real or dummy. |
| 6 | 1:10 | Open the United States page (link 2). Move K from 4 to 16. Click "play the drive". Switch "one server" and "two servers". | This page is a replay of saved results: the country does not fit in a tab. Red trips have no route; they clear as K rises. A 2,900 km trip uses the same 16 cells. Two servers need a tenth of the download. |

Links (the same paths work on a local server under `http://localhost:8000/demo/`):

1. `https://agniv.me/cs350s/demo/?from=stanford&to=sf%20general%20hospital&k=16`
2. `https://agniv.me/cs350s/demo/usa.html?km=2&trip=2&k=16&servers=1&rule=nearest`

Before the talk: open link 1 once so the hint is cached, keep both links in tabs, and
have a local copy running (`python3 -m http.server 8000` from the repository root) in case
the network fails.

## If asked

- **Does a traffic update reveal where I am?** No. Every client gets the same patch and
  none responds to it. What shows is how long you keep querying.
- **Is distributional PIR single- or multi-server?** The construction uses any classic
  PIR as a black box, so either. We did not implement it.
- **Is the traffic real?** No. One placed jam per drive, or a rush-hour model.
- **Are access lists implemented?** Evaluated on the map; not in the protocol code.
