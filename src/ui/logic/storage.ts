import type { StorageArea } from '@/models';
import { humanKib } from '@/modules/slurmParse';

// Percent of the limit used, capped at 100; an area with no known limit reads as full rather than as empty.
export const usedPct = ({ usedKib, limitKib }: StorageArea): number => (limitKib > 0 ? Math.min(100, (usedKib / limitKib) * 100) : 100);

// Green while there is room, yellow from 75% used, red from 90%.
export function storageColor(pct: number): string {
    if (pct >= 90) { return 'var(--vscode-charts-red)'; }
    if (pct >= 75) { return 'var(--vscode-charts-yellow)'; }
    return 'var(--vscode-charts-green)';
}

// humanKib, plus TB and PB: scratch quotas run to terabytes, and a shared scratch file system to petabytes.
export function humanSize(kib: number): string {
    if (kib >= 1024 ** 4) { return `${(kib / 1024 ** 4).toFixed(1)} PB`; }
    if (kib >= 1024 ** 3) { return `${(kib / 1024 ** 3).toFixed(1)} TB`; }
    return humanKib(kib);
}

// Used and total, the unit written once when both share it: "27.1 / 30.0 GB", "921.6 GB / 1.6 TB".
export function usageText({ usedKib, limitKib }: StorageArea): string {
    const used = humanSize(usedKib), limit = humanSize(limitKib);
    const [usedNum, usedUnit] = used.split(' '), [, limitUnit] = limit.split(' ');
    return usedUnit === limitUnit ? `${usedNum} / ${limit}` : `${used} / ${limit}`;
}

export function freeText({ usedKib, limitKib }: StorageArea): string {
    const free = limitKib - usedKib;
    return free > 0 ? `${humanSize(free)} free` : `${humanSize(-free)} over`;
}

const LIMIT_NAME: Record<StorageArea['source'], string> = {
    lfs: 'your quota',
    quota: 'your quota',
    df: 'the file system (no quota reported for you)',
    node: 'the compute node\'s disk, shared with other jobs on the node',
};

export function areaTitle(area: StorageArea): string {
    const limit = LIMIT_NAME[area.source];
    return `${area.path}: ${humanSize(area.usedKib)} of ${humanSize(area.limitKib)} used (${Math.round(usedPct(area))}% of ${limit}), ${freeText(area)}`;
}
