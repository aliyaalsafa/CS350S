"""Refresh a research appendix in the PRIVATE local LaTeX source, idempotently.

python3 agniv/update_explainer.py /path/outside/repo/private-navigation-explainer.tex --demo
Compile/render separately. The private paper never goes in this repository.
"""
import csv
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RESULTS = HERE / 'results'
def read(name):
    with (RESULTS / name).open() as f:
        return list(csv.DictReader(f))

source = Path(sys.argv[1]).resolve()
if source.is_relative_to(HERE.parent):
    raise SystemExit('The explainer must remain outside the repository/web-server root.')
rows = read('partition_summary.csv')
table = []
for name, cells in dict.fromkeys((r['map'], r['cells']) for r in rows):
    rect = next(r for r in rows if r['map'] == name and r['cells'] == cells and r['method'] == 'rectangular')
    flow = next(r for r in rows if r['map'] == name and r['cells'] == cells and r['method'] == 'flow')
    label = 'Stanford' if name == 'graph.json' else 'Bay Area'
    ratio = lambda key: float(flow[key]) / float(rect[key])
    table.append(f"{label} & {cells} & {100*(1-ratio('cliqueEntries')):.1f}\\% & {100*(1-ratio('publicBytesRaw')):.1f}\\% & {100*(ratio('maxRoadRecordBytes')-1):+.1f}\\% " + r"\\")
crypto = read('reporting_crypto.csv')
big = max(int(r['domain']) for r in crypto)
dpf = next(r for r in crypto if int(r['domain']) == big and r['scheme'] == 'dpf')
dense = next(r for r in crypto if int(r['domain']) == big and r['scheme'] == 'dense')
per_server = (float(dpf['server0MsPerReport']) + float(dpf['server1MsPerReport'])) / 2000
checks = sum(int(r['verifiedPairs']) for r in rows)
utility = next(r for r in read('reporting_utility.csv') if r['reports'] == '100000' and r['minCount'] == '3')

appendix = r'''
% BEGIN LOCAL RESEARCH UPDATE
\newpage
\pageheading{Research update A: graph-aware partitions}
The progress report described a cell-based fallback and proposed evaluation. The
repository subsequently gained rectangular partitions and a distance-overlay experiment.
This extension implements graph-aware partitions under \code{agniv/}; it does not
change the website or the production partition interface.

\subsection*{Implemented method}
At each recursive bisection, order intersections along four geometric projections.
Opposite ends become source and sink terminals in a unit-capacity road graph. An
iterative maximum-flow/minimum-cut algorithm finds candidate separators. Compare these
against geometric median cuts, preferring fewer crossing roads. A global leaf-node cap
of approximately 1.25 times the mean limits imbalance. A projection-only variant
separates the benefit of extra directions from the benefit of graph cuts. This is an
inertial-style experimental heuristic, not a reproduction of a published tuned library.

Nonrectangular cells use an explicit node-to-cell assignment. Their bounding boxes
overlap and cannot provide rectangle-style membership lookup. Public-size estimates charge
four bytes per graph node for this mapping, versus 16 bytes per rectangular cell.

\begin{center}
\small
\begin{tabular}{@{}lrrrr@{}}
\toprule
Map & Cells & Fewer distances & Fewer public bytes & Roads record change\\\midrule
@@PARTITION_TABLE@@
\bottomrule
\end{tabular}
\end{center}
\begin{center}
\includegraphics[width=\linewidth]{@@RESULTS@@/fig_partition_research.png}
\end{center}
\insight{\textbf{The tradeoff is real.} Graph cuts reduce the distance overlay, but can
increase the largest padded roads record and hence the SimplePIR hint. Smaller cut
counts alone are not enough to claim a universally cheaper protocol.}
The matched sweep uses both real maps, 256 and 1,024 cells, identical seeded node pairs,
and twelve 300-meter incidents per configuration. Across all methods it checks
@@CHECKS@@ source/destination cases against full-graph Dijkstra, including slowdown,
clearance, and unreachable cases. Computation uses float64; stored-weight sizes model
float32, so these are not tests of serialized float32 answers. The overlay implements
distances, not private path reconstruction. Timing samples are laptop observations.

\newpage
\pageheading{Research update B: private traffic reports}
The earlier prototype assumed an external traffic feed. This extension adds a separate
research implementation of the missing write operation: an honest driver reports one
road's integer speed to two non-colluding aggregation servers without sending either
server a plaintext road index or speed.

\subsection*{What is implemented}
For road $\alpha$ and speed $v$, define a point function over
$G=(\mathbb{Z}/2^{32}\mathbb{Z})^2$:
\[
 f_{\alpha,(1,v)}(x)=
 \begin{cases}(1,v)&x=\alpha,\\(0,0)&x\ne\alpha.\end{cases}
\]
A binary-tree distributed point function (DPF), based on the optimized construction of
Boyle, Gilboa, and Ishai, splits this into keys $k_0,k_1$ such that
\[
 \operatorname{Eval}(0,k_0,x)+\operatorname{Eval}(1,k_1,x)
 = f_{\alpha,(1,v)}(x).
\]
Each server adds its evaluations into its own count/speed-sum array. Only aggregate
shares for a matching batch are combined by a collector. Count $c$ and sum $s$ give the
mean speed $s/c$. A dense random-vector sharing baseline implements the same
functionality with a much larger upload.

\begin{center}
\begin{tikzpicture}[>=Stealth,font=\small,
 box/.style={draw=navy,fill=pale,rounded corners,align=center,minimum height=9mm,text width=3.4cm}]
\node[box] (driver) at (0,0) {Driver: road and speed};
\node[box] (s0) at (-2.3,-1.4) {Server 0: key 0\\aggregate share 0};
\node[box] (s1) at (2.3,-1.4) {Server 1: key 1\\aggregate share 1};
\node[box] (collector) at (0,-3.2) {Collector\\batch counts\\and speed sums};
\draw[->] (driver)--(s0);\draw[->] (driver)--(s1);
\draw[->] (s0)--(collector);\draw[->] (s1)--(collector);
\end{tikzpicture}
\end{center}
The implementation uses fresh CSPRNG seeds and AES-128-CTR expansion with separate leaf
counters. Versioned fixed-size keys include public domain and party identifiers.
Epochs, nonce replay checks, matching batch manifests, and finite batch-size limits
handle basic framing errors. They do not validate a malicious client's secret input.

\insight{\textbf{Verified integration, limited claim.} A small simulated road network
successfully takes three private reports through aggregation, converts the result to
traffic weights, refreshes traffic through real SimplePIR, detours, and restores the
original route after a clearance. Each refresh sends 16 traffic queries and zero roads
queries. This is a correctness demonstration, not a deployed reporting service.}

\newpage
\pageheading{Research update C: cost and privacy limits}
For the @@DOMAIN@@-road Bay Area domain, a DPF report uploads @@UPLOAD@@ bytes
in total to both servers, including modeled epoch/nonce envelopes. Dense sharing
requires @@DENSE_MB@@ MB per report. Client key generation is inexpensive, but this
unoptimized Node implementation takes about @@SERVER_SEC@@ seconds per report per
server to evaluate the full domain. Only three reports per scheme were timed at this
largest size. No production-throughput conclusion follows. Each epoch also transfers
about 3.87 MB of aggregate shares to the collector.

\begin{center}
\includegraphics[width=\linewidth]{@@RESULTS@@/fig_reporting_research.png}
\end{center}
\subsection*{Why this is not yet a complete privacy solution}
\begin{itemize}
\item \textbf{Malformed contributions:} an attack test submits a count-zero,
sum-100 contribution, paired with a count-two contribution to another road. Two honest
speeds of 10 and 20 then produce an in-range mean of 65 rather than 15, while the total
count still matches the number of reports. There are no Prio-style validity proofs.
\item \textbf{Sparse roads:} publishing only roads with at least three reports
suppresses isolated observations, but the collector still sees all exact aggregates.
This threshold is a publication filter, not cryptographically enforced privacy.
\item \textbf{Repeated releases:} sums of 60 for three reports and 140 for four reports
reveal that the added speed was 80, although both batches exceed the threshold.
No differential-privacy mechanism or cross-epoch privacy accounting is implemented.
\item \textbf{Metadata and collusion:} network addresses, timing, fabricated identities,
and collusion remain outside this prototype. Both roles are simulated locally;
independence is a deployment assumption. The implementation is not audited.
\end{itemize}
In a separately labeled plaintext synthetic workload with 100,000 reports, a
three-report threshold releases only @@COVERAGE@@\% of roads. This utility simulation
did not execute 100,000 DPF reports. It illustrates the coverage cost of sparse-road
filters, not a calibrated model of actual vehicle density.

\subsection*{Sources and next research questions}
\small
Boyle, Gilboa, Ishai. \emph{Function Secret Sharing: Improvements and Extensions},
CCS 2016, Fig. 1. \href{https://doi.org/10.1145/2976749.2978429}{Paper and construction}.
\par
Corrigan-Gibbs and Boneh. \emph{Prio: Private, Robust, and Scalable Computation of
Aggregate Statistics}, NSDI 2017.
\href{https://www.usenix.org/conference/nsdi17/technical-sessions/presentation/corrigan-gibbs}{Official paper page}.
% END LOCAL RESEARCH UPDATE
'''
replacements = {
    '@@PARTITION_TABLE@@': '\n'.join(table),
    '@@RESULTS@@': str(RESULTS),
    '@@CHECKS@@': f'{checks:,}',
    '@@DOMAIN@@': f'{big:,}',
    '@@UPLOAD@@': f"{int(float(dpf['uploadBytesPerReport'])):,}",
    '@@DENSE_MB@@': f"{float(dense['uploadBytesPerReport'])/1e6:.2f}",
    '@@SERVER_SEC@@': f'{per_server:.2f}',
    '@@COVERAGE@@': f"{100*float(utility['coverage']):.2f}",
}
for key, value in replacements.items():
    appendix = appendix.replace(key, value)
text = source.read_text()
if '--demo' in sys.argv or 'Research update D: demo integration' in text:
    appendix = appendix.replace(
        'This extension implements graph-aware partitions under \\code{agniv/}; it does not\n'
        'change the website or the production partition interface.',
        'The initial extension implemented graph-aware partitions under \\code{agniv/}.\n'
        'A later local integration exposes them in the demo (update D).')
    demo_update = r'''
\newpage
\normalsize
\pageheading{Research update D: demo integration}
The local demo now has a \textbf{graph-aware} partition button beside balanced and grid.
Balanced rectangles remain the default. Open
\url{http://localhost:8000/demo/?partition=graph};
append \code{\&map=stanford} for the smaller Stanford map.
This adds graph-aware cells to the existing navigation demonstration. The exact
distance overlay and private reporting remain separate research experiments.

\subsection*{What changes in the demo}
\begin{enumerate}
\item \textbf{Offline partitioning.} Precomputed graph cuts assign each intersection to
one cell. A map-file SHA-256 binds each assignment to its map; missing or stale assets
produce an error and permit switching back to balanced. Balanced and graph-aware modes
have separate hint-cache entries.
\item \textbf{Public lookup.} Positions and cell labels let the client find the nearest
intersection using a local spatial index. Query planning ranks cells by their actual
intersections rather than overlapping bounding boxes. Driving uses an intersection's
exact assignment, including when distinct intersections share coordinates.
\item \textbf{Displayed areas.} The map samples nearest-intersection membership on a
768-by-768 grid and draws its contours. These are approximate areas for display;
tiny or off-map cells may be represented by a small marker. Query selection uses the
assignment and positions, never these drawn outlines.
\item \textbf{Existing protocol.} Trips still send exactly $K$ roads and $K$ traffic
queries. Scheduled refreshes still send $K$ traffic queries and no roads queries.
The public arterial backbone, rather than the exact distance overlay, connects
unfetched portions. Traffic weights survive partition switches.
\end{enumerate}

\subsection*{Costs and interpretation}
The demo models its public cell map as float32 $x,y$ positions and a uint16 cell label
per intersection, plus a four-byte header:
\[
 B_{\mathrm{cells}}=4+10|V|.
\]
This is approximately 0.53 MB on Stanford and 2.02 MB on the Bay Area map.
It is included in the displayed one-time download; the map artwork and display
contours are excluded, as with the demo's other visualization assets. Earlier overlay
benchmarks charged only four bytes per node for assignment, so their byte savings
must not be read as this demo's complete setup cost.

Graph cuts can also increase the largest padded roads record: at the Bay Area demo's
1,024 cells, 5,338 bytes versus 4,815 for balanced rectangles. Thus fewer crossing
roads do not guarantee a smaller SimplePIR hint or a faster trip. This integration
demonstrates feasibility; it does not establish a speedup or optimal partitioning.

\insight{\textbf{Verified locally.} All 55 unit/experiment tests pass. Browser checks
on both maps cover routing, slowdown and clearance, driving, partition switches,
hint-cache reload, mobile display, and pan/zoom. Active congestion survives switching
between graph-aware and balanced modes; clearing it restores the original oracle
cost. Missing and stale partition assets recover through balanced mode.}
All integration changes remain local and uncommitted. The personal explainer remains
outside the repository and website.
% END LOCAL RESEARCH UPDATE
'''
    appendix = appendix.replace('% END LOCAL RESEARCH UPDATE', demo_update)
if '% BEGIN LOCAL RESEARCH UPDATE' in text:
    text = text.split('% BEGIN LOCAL RESEARCH UPDATE')[0].rstrip() + '\n\\end{document}\n'
if '\\usepackage{graphicx}' not in text:
    text = text.replace('\\usepackage[T1]{fontenc}', '\\usepackage[T1]{fontenc}\n\\usepackage{graphicx}')
text = text.replace('\\end{document}', appendix + '\n\\end{document}')
source.write_text(text)
print('updated private explainer source:', source)
