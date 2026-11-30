"""Plot the new experiments only; does not replace historical figures."""
import csv
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parent / 'results'
def read(name):
    with (ROOT / name).open() as f:
        return list(csv.DictReader(f))

plt.rcParams.update({'font.size': 9, 'axes.spines.top': False, 'axes.spines.right': False})
rows = read('partition_summary.csv')
groups = list(dict.fromkeys((r['map'], r['cells']) for r in rows))
lookup = {(r['map'], r['cells'], r['method']): r for r in rows}
fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.6), layout='constrained')
for ax, key, title in zip(axes, ['cliqueEntries', 'publicBytesRaw', 'maxRoadRecordBytes'],
                         ['Overlay distance entries', 'Public bytes (incl. assignments)', 'Largest padded roads record']):
    x = np.arange(len(groups))
    for j, method in enumerate(['projection', 'flow']):
        vals = [float(lookup[(*g, method)][key]) / float(lookup[(*g, 'rectangular')][key]) for g in groups]
        ax.bar(x + (j - .5) * .35, vals, .35, label=method, color=['#a5b9cc', '#285778'][j])
    ax.axhline(1, color='#666', linewidth=.8, linestyle='--')
    ax.set_xticks(x, [f'{"Stanford" if g[0] == "graph.json" else "Bay Area"}\n{g[1]}' for g in groups], fontsize=8)
    ax.set_title(title); ax.set_ylabel('Ratio to rectangular baseline'); ax.set_ylim(0, max(1.45, ax.get_ylim()[1]))
axes[0].legend(frameon=False, fontsize=8)
fig.savefig(ROOT / 'fig_partition_research.png', dpi=200); plt.close(fig)

rows = read('reporting_crypto.csv'); domains = sorted({int(r['domain']) for r in rows})
fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.6), layout='constrained')
for ax, key, title in zip(axes[:2], ['uploadBytesPerReport', 'server0MsPerReport'], ['Client upload per report (both servers)', 'Server 0 elapsed time per report']):
    x = np.arange(len(domains))
    for j, method in enumerate(['dense', 'dpf']):
        vals = [float(next(r for r in rows if int(r['domain']) == d and r['scheme'] == method)[key]) for d in domains]
        ax.bar(x + (j - .5) * .35, vals, .35, label=method, color=['#a5b9cc', '#285778'][j])
    ax.set_xticks(x, [f'{d:,}' for d in domains], fontsize=8); ax.set_xlabel('Road domain'); ax.set_yscale('log')
    ax.set_ylabel('Bytes' if key.startswith('upload') else 'Milliseconds'); ax.set_title(title, fontsize=9)
axes[0].legend(frameon=False, fontsize=8)
utility = read('reporting_utility.csv')
for reports, style in [('10000', 'o-'), ('100000', 's-')]:
    rr = [r for r in utility if r['reports'] == reports]
    axes[2].plot([int(r['minCount']) for r in rr], [100 * float(r['coverage']) for r in rr], style, label=f'{int(reports):,} reports')
axes[2].set_title('Synthetic publication coverage', fontsize=9); axes[2].set_xlabel('Minimum report count'); axes[2].set_ylabel('% of all Bay Area roads')
axes[2].legend(frameon=False, fontsize=8); axes[2].set_ylim(bottom=0)
fig.savefig(ROOT / 'fig_reporting_research.png', dpi=200); plt.close(fig)
print('wrote new partition and reporting figures')
