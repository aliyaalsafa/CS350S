#!/usr/bin/env python3
# Figures for agniv/evaluation.md, from the CSVs in agniv/results/.
#   python3 agniv/plot.py
# Writes agniv/results/fig_*.png. Needs matplotlib. Style follows eval/plot.py.
import csv, os
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results')
# Categorical slots 1-4 of the validated reference palette, in fixed order. The simple
# baseline (no PIR) is always drawn in ink, dashed, so it reads as the reference line.
BLUE, ORANGE, AQUA, YELLOW = '#2a78d6', '#eb6834', '#1baf7a', '#eda100'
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


# Q1. Cumulative client bytes against drives taken, for sparse and for dense traffic.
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
        ax.set_title(title)
        ax.set_xlabel('drives taken')
        ax.set_xticks([0, 5, 10, 15, 20])
    axes[0].set_ylabel('client bytes so far (MB)')
    axes[0].legend(fontsize=7, loc='upper left')
    save(fig, 'fig_amortize.png')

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

# Q3. What one client transfers per minute to keep its traffic current.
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

# Q4. Drives with a jam on the route: travel time against the all-knowing driver.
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

# A client holding the whole map, in a rush hour: travel time against bytes per period.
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
