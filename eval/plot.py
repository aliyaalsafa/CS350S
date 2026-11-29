#!/usr/bin/env python3
# Figures for the final report, from the CSVs in eval/results/.
#   python3 eval/plot.py
# Writes eval/results/fig_*.png. Needs matplotlib.
import csv, os, sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
R = os.path.join(HERE, 'results')
# Validated categorical slots 1-3 (dataviz reference palette); fixed order, never cycled.
C = ['#2a78d6', '#eb6834', '#1baf7a']
BLUE, ORANGE, AQUA = C  # the baseline without PIR is drawn in ink, dashed, as the reference line
INK, MUTED, GRID = '#0b0b0b', '#52514e', '#e4e3df'

plt.rcParams.update({
    'font.size': 9, 'axes.edgecolor': MUTED, 'axes.labelcolor': INK, 'xtick.color': MUTED, 'ytick.color': MUTED,
    'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': GRID, 'grid.linewidth': .6,
    'legend.frameon': False, 'lines.linewidth': 2, 'lines.markersize': 5, 'figure.dpi': 200, 'savefig.bbox': 'tight',
})


def load(name):
    path = os.path.join(R, name)
    if not os.path.exists(path):
        print('skip', name, '(missing)')
        return None
    with open(path) as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for k, v in r.items():
            try:
                r[k] = float(v)
            except ValueError:
                pass
    return rows


def save(fig, name):
    fig.savefig(os.path.join(R, name))
    plt.close(fig)
    print('wrote eval/results/' + name)


# 1. PIR scaling: server time per query, and what the client downloads before querying.
rows = load('pir_scaling.csv')
if rows:
    R512 = [r for r in rows if r['recordBytes'] == 512]
    fig, (a, b) = plt.subplots(1, 2, figsize=(7, 2.6))
    for i, (scheme, name) in enumerate([('simplepir', 'SimplePIR'), ('xor2', 'Two-server XOR (per server)')]):
        pts = sorted((r['dbBytes'] / 1e6, r['answerMs']) for r in R512 if r['scheme'] == scheme)
        a.plot(*zip(*pts), marker='o', color=C[i], label=name)
    a.set(xscale='log', yscale='log', xlabel='database size (MB), 512 B records', ylabel='server time per query (ms)')
    a.legend(loc='upper left')
    for i, (scheme, key, name) in enumerate([('simplepir', 'offlineBytes', 'SimplePIR hint'), ('download_all', 'downBytes', 'download whole DB')]):
        pts = sorted((r['dbBytes'] / 1e6, r[key] / 1e6) for r in R512 if r['scheme'] == scheme)
        b.plot(*zip(*pts), marker='o', color=C[i], label=name)
    b.set(xscale='log', yscale='log', xlabel='database size (MB), 512 B records', ylabel='one-time client download (MB)')
    b.legend(loc='upper left')
    fig.subplots_adjust(wspace=.35)
    save(fig, 'fig_pir_scaling.png')

# 2. Update cost: incremental vs full rebuild, by incident radius.
rows = load('update_cost.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.6, 2.6))
    xs = [r['radiusM'] for r in rows]
    series = [('baselineFullRebuildMs', 'Full rebuild (static preprocessing)'),
              ('simplepirTrafficPatchMs', 'SimplePIR traffic DB, hint patch'),
              ('xorTrafficUpdateMs', 'Two-server traffic DB, overwrite')]
    for i, (k, name) in enumerate(series):
        ax.plot(xs, [max(r[k], 1e-4) for r in rows], marker='o', color=C[i], label=name)
    ax.set(xscale='log', yscale='log', xlabel='incident radius (m)', ylabel='server update time (ms)')
    ax.set_xticks(xs, [f'{int(x)}' for x in xs])
    ax.legend(loc='center left', bbox_to_anchor=(0, .62), fontsize=7)
    save(fig, 'fig_update_cost.png')

# 3. Route quality: route found and P90 stretch vs K, per public cell-selection policy.
rows = load('route_quality.csv')
if rows:
    names = {'corridor': 'Corridor only', 'backbone': 'Ends + public backbone', 'hybrid': 'Ends + corridor + backbone'}
    for cells in sorted({r['cells'] for r in rows}):
        fig, (a, b) = plt.subplots(1, 2, figsize=(7, 2.6))
        for i, policy in enumerate(names):
            rs = sorted((r for r in rows if r['cells'] == cells and r.get('policy', 'corridor') == policy), key=lambda r: r['K'])
            if not rs:
                continue
            Ks = [r['K'] for r in rs]
            a.plot(Ks, [100 * r['found'] for r in rs], marker='o', color=C[i], label=names[policy])
            ok = [(k, r['stretchP90']) for k, r in zip(Ks, rs) if r['stretchP90'] == r['stretchP90']]
            b.plot(*zip(*ok), marker='o', color=C[i], label=names[policy])
        a.set(xlabel=f'K (private cells per trip, of {int(cells)})', ylabel='feasible trips with a route (%)', ylim=(0, 102))
        b.set(xlabel=f'K (private cells per trip, of {int(cells)})', ylabel='90th-percentile stretch\n(private / best)')
        a.legend(loc='lower right', fontsize=7)
        fig.subplots_adjust(wspace=.35)
        save(fig, f'fig_route_quality_{int(cells)}.png')

# 4. Drives: travel time relative to the non-private oracle.
rows = load('drives.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.6, 2.6))
    for i, (k, name) in enumerate([('liveVsOracle', 'Private, live traffic (ours)'), ('staleVsOracle', 'Private, traffic at departure only')]):
        xs = sorted(r[k] for r in rows)
        ys = [100 * (j + 1) / len(xs) for j in range(len(xs))]
        ax.step(xs, ys, where='post', color=C[i], label=name)
    ax.set(xlabel='travel time / non-private oracle', ylabel='drives (%, cumulative)', ylim=(0, 102))
    ax.legend(loc='lower right', fontsize=7)
    save(fig, 'fig_drives.png')

# 5. Embeddings: exact recovery vs record size, by storage precision.
rows = load('embedding_cells.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.6, 2.6))
    # Distinct cell sizes only (two target sizes can yield the same k-d cells).
    rows = list({round(r['nodes_per_record']): r for r in reversed(rows)}.values())[::-1]
    rows.sort(key=lambda r: r['nodes_per_record'])
    xs = [r['nodes_per_record'] for r in rows]
    for i, (q, name) in enumerate([('f64', 'float64 (8p bytes)'), ('f32', 'float32 (4p bytes)'), ('i16', '16-bit fixed point (2p bytes)')]):
        ax.plot(xs, [100 * r[f'exact_{q}'] for r in rows], marker='o', color=C[i], label=name)
    ax.set(xlabel='intersections per cell record', ylabel='cells recovered exactly (%)', ylim=(-2, 102))
    ax.set_title(f"{rows[0]['embedding']} embedding, p = {int(rows[0]['p'])}", fontsize=9, color=INK)
    ax.legend(loc='upper right', fontsize=7)
    save(fig, 'fig_embedding.png')

# 6. Cell size: padding vs queries per trip vs per-trip and one-time download.
for name in sorted(f for f in os.listdir(R) if f.startswith('cell_tradeoff') and f.endswith('.csv')):
    rows = load(name)
    tag = name[len('cell_tradeoff'):-4]
    fig, axes = plt.subplots(1, 3, figsize=(9, 2.6))
    for i, part in enumerate(['balanced', 'grid']):
        rs = sorted((r for r in rows if r['partition'] == part), key=lambda r: r['cells'])
        if not rs:
            continue
        N = [r['cells'] for r in rs]
        label = 'k-d balanced cells' if part == 'balanced' else 'uniform grid'
        axes[0].plot(N, [r['paddingOverhead'] for r in rs], marker='o', color=C[i], label=label)
        axes[1].plot(N, [r['K90'] for r in rs], marker='o', color=C[i], label=label)
        axes[2].plot(N, [(r['tripUpBytes'] + r['tripDownBytes']) / 1e6 for r in rs], marker='o', color=C[i], label=label)
        if part == 'balanced':
            axes[2].plot(N, [r['hintBytes'] / 1e6 for r in rs], marker='s', ls='--', lw=1.5, color=C[2], label='one-time hint (balanced)')
    axes[0].set(xscale='log', ylabel='padding overhead (×)', xlabel='cells')
    axes[1].set(xscale='log', yscale='log', ylabel='K for 90% of trips', xlabel='cells')
    axes[2].set(xscale='log', yscale='log', ylabel='MB', xlabel='cells')
    axes[2].set_title('per-trip traffic (solid) vs hint', fontsize=8, color=INK)
    axes[0].legend(loc='upper left', fontsize=7); axes[2].legend(loc='upper right', fontsize=6)
    fig.subplots_adjust(wspace=.4)
    save(fig, f'fig_cell_tradeoff{tag}.png')

# 7. Baseline: cumulative client bytes against drives taken, for sparse and for dense traffic.
rows = load('amortize.csv')
if rows:
    fig, axes = plt.subplots(1, 2, figsize=(7.4, 2.9))
    names = [('download_all', 'download map + all traffic', INK, '--'), ('simplepir_simplepir', 'SimplePIR roads + traffic (default)', BLUE, '-'),
             ('xor_xor', 'two-server roads + traffic', ORANGE, '-'), ('map_xor', 'download map, two-server traffic', AQUA, '-')]
    for ax, mode, title in zip(axes, ['gzip', 'raw'], ['sparse traffic (1% of roads slowed)', 'dense traffic (every road changes every 30 s)']):
        for key, label, color, style in names:
            r = next(x for x in rows if x['design'] == key and x['compression'] == mode)
            xs = list(range(0, 21))
            ys = [(r['oneTimeBytes'] + n * r['perDriveBytes']) / 1e6 for n in xs]
            ax.plot(xs, ys, style, color=color, label=label, linewidth=1.6 if style == '--' else 2)
        ax.set_title(title, fontsize=9, loc='left')
        ax.set_xlabel('drives taken')
        ax.set_xticks([0, 5, 10, 15, 20])
    axes[0].set_ylabel('client bytes so far (MB)')
    axes[0].legend(fontsize=7, loc='upper left')
    save(fig, 'fig_amortize.png')

# 8. What one client transfers per minute to keep its traffic current.
rows = load('traffic_rate.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.9, 2.9))
    for key, label, color, style in [('broadcast_deltas', 'no PIR: receive changed bytes', INK, '--'), ('refetch_vector', 'no PIR: refetch all traffic', INK, ':'),
                                     ('simplepir_patches', 'SimplePIR + hint patches (default)', BLUE, '-'), ('two_server', 'two-server PIR', ORANGE, '-')]:
        rs = sorted([r for r in rows if r['design'] == key], key=lambda r: r['incidentsPerMin'])
        ax.plot([r['incidentsPerMin'] for r in rs], [r['clientBytesPerMin'] / 1e3 for r in rs], style, color=color, label=label, marker='o' if style == '-' else None, linewidth=1.6 if style != '-' else 2)
    ax.set_xscale('log'); ax.set_yscale('log')
    ax.set_xlabel('incidents per minute in the Bay Area')
    ax.set_ylabel('one client, kB per minute')
    ax.legend(fontsize=7)
    save(fig, 'fig_traffic_rate.png')

# 9. Bay Area drives with a jam on the route: travel time against the all-knowing driver.
rows = load('drives_bayarea.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.9, 2.9))
    series = [('staleVsOracle', 'traffic at departure only', ORANGE), ('liveVsOracle', 'K cells by PIR, checked every 30 s', BLUE)]
    if 'fullmapVsOracle' in rows[0]:
        series.append(('fullmapVsOracle', 'whole map downloaded, traffic by PIR', AQUA))
    for key, label, color in series:
        xs = sorted(r[key] for r in rows)
        ax.step(xs, [100 * (i + 1) / len(xs) for i in range(len(xs))], where='post', color=color, label=label)
    ax.set_xlim(.98, 2)
    ax.set_xlabel('travel time ÷ all-knowing, non-private driver')
    ax.set_ylabel(f'drives (%, cumulative, n = {len(rows)})')
    ax.legend(fontsize=7, loc='lower right')
    save(fig, 'fig_drives_bayarea.png')

# 10. A client holding the whole map, in a rush hour: travel time against bytes per period.
rows = load('fullmap.csv')
if rows:
    fig, ax = plt.subplots(figsize=(5.2, 3.1))
    for flag, label, color in [(1, 'K private queries + public arterial traffic', BLUE), (0, 'K private queries only', ORANGE)]:
        rs = sorted([r for r in rows if r['arterialFile'] == flag], key=lambda r: r['privateQueriesPerPeriod'])
        xs = [max(r['bytesPerPeriod'] / 1e3, .7) for r in rs]  # the client told nothing sits at the left edge
        ys = [r['meanVsOracle'] for r in rs]
        ax.errorbar(xs, ys, yerr=[[r['meanVsOracle'] - r['ci95Low'] for r in rs], [r['ci95High'] - r['meanVsOracle'] for r in rs]], fmt='-o', color=color, label=label, capsize=2, linewidth=1.6)
        for r, x, y in zip(rs, xs, ys):
            k = int(r['privateQueriesPerPeriod'])
            text = 'told nothing' if r['client'] == 'blind' else f'K = {k}' if flag == 0 or k == 0 else str(k)
            ax.annotate(text, (x, y), xytext=(14 if r['client'] == 'blind' else 0, 9 if flag == 0 or k == 0 else -12), textcoords='offset points', ha='center', fontsize=7, color=MUTED)
    ax.plot([rows[0]['refetchAllBytesPerPeriod'] / 1e3], [1], 's', color=INK, label='no PIR: refetch all traffic', zorder=3)
    ax.axhline(1, color=INK, linestyle='--', linewidth=1)
    ax.set_xscale('log')
    ax.set_xlabel('client kB per 30 s period')
    ax.set_ylabel(f"travel time ÷ all-knowing driver\n(mean, 95% CI, n = {int(rows[0]['drives'])})")
    ax.legend(fontsize=7, loc='upper right')
    save(fig, 'fig_fullmap.png')
