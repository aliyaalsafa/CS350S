#!/usr/bin/env python3
# Figures for agniv/evaluation.md, from the CSVs in agniv/results/. The figures of the
# experiments that moved to eval/ are drawn by eval/plot.py.
#   python3 agniv/plot.py
# Writes agniv/results/fig_*.png. Needs matplotlib. Style follows eval/plot.py.
import csv, os
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results')
# Categorical slots 1-3 of the validated reference palette, in fixed order. The simple
# baseline (no PIR) is always drawn in ink, dashed, so it reads as the reference line.
BLUE, ORANGE, AQUA = '#2a78d6', '#eb6834', '#1baf7a'
INK, MUTED, GRID = '#0b0b0b', '#52514e', '#e4e3df'
plt.rcParams.update({
    'font.size': 9, 'axes.edgecolor': MUTED, 'axes.labelcolor': INK, 'xtick.color': MUTED, 'ytick.color': MUTED,
    'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': GRID, 'grid.linewidth': .6,
    'legend.frameon': False, 'lines.linewidth': 2, 'lines.markersize': 5, 'figure.dpi': 200, 'savefig.bbox': 'tight',
    'axes.titlesize': 9, 'axes.titlelocation': 'left',
})


def load(name):
    path = os.path.join(R, name)
    if not os.path.exists(path):
        print('skip', name, '(missing)')
        return None
    rows = list(csv.DictReader(open(path)))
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
    print('wrote', name)


# Q2. Regions named in the clear: the hint against simply downloading the region.
rows = load('shard.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.9, 2.9))
    side = lambda r: r['regionKm']
    fixed = sorted([r for r in rows if r['sweep'] in ('both', 'fixed_record')], key=side)
    many = sorted([r for r in rows if r['sweep'] in ('both', 'fixed_cells')], key=side)
    ax.plot([side(r) for r in fixed], [r['downloadRegionBytes'] / 1e6 for r in fixed], '--o', color=INK, linewidth=1.6, label="download the region's map")
    ax.plot([side(r) for r in fixed], [r['hintBytes'] / 1e6 for r in fixed], '-o', color=BLUE, label='hint, same record size')
    ax.plot([side(r) for r in many], [r['hintBytes'] / 1e6 for r in many], '-o', color=ORANGE, label='hint, 1,024 cells per region')
    ax.set_yscale('log')
    ax.set_xticks([15, 30, 60])
    ax.set_xlabel('side of the region the client names (km)')
    ax.set_ylabel('one-time download (MB)')
    ax.legend(fontsize=7)
    save(fig, 'fig_shard.png')

# Scaling. Coverage of the arterial backbone against K, and the exact overlay.
rows = load('coverage.csv')
if rows:
    fig, ax = plt.subplots(figsize=(3.9, 2.9))
    ks = [r['K'] for r in rows]
    ax.fill_between(ks, [100 * r['ci95Low'] for r in rows], [100 * r['ci95High'] for r in rows], color=BLUE, alpha=.15, linewidth=0)
    ax.plot(ks, [100 * r['routesFound'] for r in rows], '-o', color=BLUE, label='backbone: a route found (95% CI)')
    ax.plot(ks, [100 * r['exactRoutes'] for r in rows], '-o', color=ORANGE, label='backbone: the best route found')
    ax.axhline(100, color=INK, linestyle='--', linewidth=1.6, label='exact overlay, 2 private cells')
    ax.set_xscale('log', base=2)
    ax.set_xticks(ks); ax.set_xticklabels([str(int(k)) for k in ks])
    ax.set_ylim(0, 104)
    ax.set_xlabel('K (private cells per trip, of 1,024)')
    ax.set_ylabel(f"trips (%, n = {int(rows[0]['trips'])})")
    ax.legend(fontsize=7, loc='lower right')
    save(fig, 'fig_coverage.png')

# Scaling. The one-time download and the server's work as the map grows.
rows = load('scale.csv')
if rows:
    fig, axes = plt.subplots(1, 2, figsize=(7.4, 2.9))
    xs = [r['mapMultiple'] for r in rows]
    axes[0].plot(xs, [r['downloadAllGzipBytes'] / 1e6 for r in rows], '--o', color=INK, linewidth=1.6, label='download the map (gzip)')
    axes[0].plot(xs, [r['hintBytes'] / 1e6 for r in rows], '-o', color=BLUE, label='SimplePIR roads hint')
    axes[0].set_ylabel('one-time download (MB)')
    axes[0].legend(fontsize=7)
    axes[1].plot(xs, [r['serverCoreSecPerTrip'] for r in rows], '-o', color=BLUE, label='from the 1× scan rate')
    axes[1].set_ylabel('server core-seconds per trip (K = 16)')
    measured = [r for r in load('scale_measured.csv') or [] if r.get('database', 'roads') == 'roads']
    if measured:
        axes[1].plot([r['mapMultiple'] for r in measured], [16 * r['answerMs'] / 1000 for r in measured], 's', color=ORANGE, label='measured scan', zorder=3)
        axes[1].legend(fontsize=7)
    for ax in axes:
        ax.set_xscale('log', base=2); ax.set_yscale('log')
        ax.set_xticks(xs); ax.set_xticklabels([f'{int(x)}×' for x in xs])
        ax.set_xlabel('map size (× the Bay Area extract)')
    fig.subplots_adjust(wspace=.3)
    save(fig, 'fig_scale.png')

# The United States. Share of trips the K-cell client can route, by trip length.
series = [('usa_kneeded.csv', BLUE, '-o', 'United States, 1 to 40 km'), ('usa_kneeded_50-300km.csv', ORANGE, '-o', 'United States, 50 to 300 km'),
          ('usa_kneeded_1000-4000km.csv', AQUA, '-o', 'United States, 1,000 to 4,000 km'), ('bayarea_kneeded.csv', INK, '--', 'Bay Area, 1 to 40 km')]
loaded = [(load(f), c, m, l) for f, c, m, l in series]
if all(rows for rows, *_ in loaded):
    fig, ax = plt.subplots(figsize=(4.6, 3.1))
    for rows, color, mark, label in loaded:
        rows = [r for r in rows if r['K'] <= 128]
        ax.plot([r['K'] for r in rows], [100 * r['nearestRouted'] for r in rows], mark, color=color, linewidth=1.6 if mark == '--' else 2, label=label)
    ax.set_xscale('log', base=2)
    ks = [2, 4, 8, 16, 32, 64, 128]
    ax.set_xticks(ks); ax.set_xticklabels([str(k) for k in ks])
    ax.set_ylim(0, 104)
    ax.set_xlabel('K (private cells per trip)')
    ax.set_ylabel('trips with a route (%)')
    ax.legend(fontsize=7, loc='lower right')
    save(fig, 'fig_usa_kneeded.png')

# The United States. What a driving client downloads and uploads every 30 s, against the
# size of the region it lets the server know it is in.
regions, churn, bay = load('usa_regions.csv'), load('usa_churn.csv'), load('bayarea_churn.csv')
if regions and churn and bay:
    fig, ax = plt.subplots(figsize=(4.6, 3.1))
    xs = [r['intersectionsPerRegion'] for r in regions]
    ax.plot(xs, [churn[0]['vectorGzipMean'] * r['intersectionsPerRegion'] / regions[0]['intersectionsPerRegion'] / 1e3 for r in regions], '--', color=INK, linewidth=1.6, label="all of the region's traffic, no PIR")
    ax.plot([bay[0]['segments'] / 241612 * 201763], [bay[0]['vectorGzipMean'] / 1e3], 's', color=INK, label='the same, Bay Area map (measured)')
    ax.plot(xs, [8 * r['simplepirTrafficQueryBytes'] / 1e3 for r in regions], '-o', color=BLUE, label='8 private queries, SimplePIR')
    ax.plot(xs, [8 * r['twoServerTrafficQueryBytes'] / 1e3 for r in regions], '-o', color=ORANGE, label='8 private queries, two servers')
    ax.set_xscale('log'); ax.set_yscale('log')
    ax.set_xlabel('intersections in the region the client names')
    ax.set_ylabel('traffic per 30 s (kB)')
    ax.legend(fontsize=7)
    save(fig, 'fig_usa_regions.png')

# The demo page before and after the work moved off the main thread.
rows = load('pageperf.csv')
if rows:
    def med(label, key):
        xs = sorted(r[key] for r in rows if r['label'] == label and r['map'] == 'bayarea' and r[key] == r[key])
        return xs[len(xs) // 2] / 1000 if xs else float('nan')
    after = [r['label'] for r in rows if r['label'] != 'baseline'][-1]
    metrics = [('streets', 'streets on screen'), ('ready', 'ready, first visit'), ('readyAgain', 'ready, later visits'), ('longTotal', 'main thread blocked at startup'), ('trip', 'one trip fetched')]
    fig, ax = plt.subplots(figsize=(5.2, 2.6))
    for i, (key, label) in enumerate(metrics):
        b, a = med('baseline', key), med(after, key)
        ax.barh(i - .19, b, height=.34, color='#b9b8b2')
        ax.barh(i + .19, a, height=.34, color=BLUE)
        ax.text(b + .08, i - .19, f'{b:.1f} s', va='center', fontsize=7.5, color=MUTED)
        ax.text(a + .08, i + .19, f'{a:.1f} s', va='center', fontsize=7.5, color=MUTED)
    ax.set_yticks(range(len(metrics))); ax.set_yticklabels([m[1] for m in metrics])
    ax.invert_yaxis()
    ax.grid(axis='y', visible=False)
    ax.set_xlabel('seconds (Bay Area map, headless Chrome, power-saver laptop)')
    ax.legend(handles=[plt.Rectangle((0, 0), 1, 1, color='#b9b8b2'), plt.Rectangle((0, 0), 1, 1, color=BLUE)], labels=['before', 'after'], fontsize=7, loc='lower right')
    save(fig, 'fig_pageperf.png')
