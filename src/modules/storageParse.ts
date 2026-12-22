import { StorageArea } from '../models';

// Pure storage-quota text helpers (no SSH/vscode), so they unit-test in isolation. See storageParse.test.ts.

// One read-only pass over the user's storage areas: $HOME, $SCRATCH, $WORK, $PROJECT, and ~/scratch for sites that link
// scratch into the home folder instead of setting $SCRATCH (PACE). For each that is a folder, its real path (links
// followed), its df row, and on Lustre its `lfs quota`. Then `quota -w` once, for NFS and local quotas. A tool a host
// lacks prints nothing; the trailing `true` keeps `quota`'s over-quota exit status from failing the command. Each tool
// gets STORAGE_TIMEOUT_S: a hung NFS or Lustre mount freezes them, and a frozen command would hold the host's one shell,
// stalling every session poll queued behind it.
const STORAGE_TIMEOUT_S = 10;
const t = `timeout ${STORAGE_TIMEOUT_S}`;

export const STORAGE_COMMAND = 'for a in "home:$HOME" "scratch:$SCRATCH" "work:$WORK" "project:$PROJECT" "scratch:$HOME/scratch"; do'
    + ' v=${a%%:*}; d=${a#*:}; [ -n "$d" ] && [ -d "$d" ] || continue; d=$(cd "$d" && pwd -P) || continue;'
    + ` echo "@@area $v $d"; ${t} df -Pk "$d" 2>/dev/null | tail -n +2;`
    + ` if [ "$(${t} stat -f -c %T "$d" 2>/dev/null)" = lustre ]; then echo @@lfs; ${t} lfs quota -q -u "$USER" "$d" 2>/dev/null; fi;`
    + ` done; echo @@quota; ${t} quota -w 2>/dev/null; true`;

// The compute node's /tmp, run inside a job by srun. The job script unsets $TMPDIR, so the session's scratch files land
// in /tmp; where Slurm gives each job its own /tmp, the srun step shares the job's.
export const NODE_DISK_COMMAND = `echo "@@area node /tmp"; ${t} df -Pk /tmp | tail -n +2`;

interface DfRow { device: string; usedKib: number; availKib: number; mount: string }
interface Limit { usedKib: number; limitKib: number }
interface Section { name: string; path: string; df?: DfRow; lfs: string[] }

// A block count as quota tools print it: a trailing * marks a count over its soft limit.
const kib = (token: string): number => Number(token.replace(/\*$/, ''));
const isCount = (token: string): boolean => /^\d+\*?$/.test(token);

/* `df -Pk` row; -P keeps it on one line whatever the device name's length:
nfs01:/export/home  52428800  22020096  30408704      43% /home
*/
function parseDfRow(line: string): DfRow | undefined {
    const [device, , used, avail, , ...mount] = line.trim().split(/\s+/);
    if (!device || !used || !avail || !mount.length || !isCount(used) || !isCount(avail)) { return undefined; }
    return { device, usedKib: kib(used), availKib: kib(avail), mount: mount.join(' ') };
}

// The soft quota is the advertised one; a host that sets only a hard limit has quota 0.
const limitOf = (used: string, quota: string, limit: string): Limit | undefined => {
    const limitKib = kib(quota) || kib(limit);
    return limitKib > 0 ? { usedKib: kib(used), limitKib } : undefined;
};

/* `lfs quota -q -u $USER <dir>`, in KiB. A long mount point wraps the counts onto the next line. The grace column
sits after the first three counts, so they are always used, quota and limit:
/scratch/delta  1048576*  1000000  2000000  -  1200  0  0  -
*/
function parseLfs(lines: string[]): Limit | undefined {
    const [used, quota, limit] = lines.join(' ').trim().split(/\s+/).filter(isCount);
    return used && quota && limit ? limitOf(used, quota, limit) : undefined;
}

/* `quota -w`, in KiB; an unset grace column is blank, so only the first three counts are read:
Disk quotas for user researcher (uid 41237):
     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace
nfs01:/export/home 22020096  52428800 57671680           161230       0       0
*/
function parseQuota(lines: string[]): Map<string, Limit> {
    const limits = new Map<string, Limit>();
    for (const line of lines) {
        const [device, used, quota, limit] = line.trim().split(/\s+/);
        if (!device || !used || !quota || !limit || ![used, quota, limit].every(isCount)) { continue; }
        const found = limitOf(used, quota, limit);
        if (found) { limits.set(device, found); }
    }
    return limits;
}

// The quota for a df device: its own row, else the row of the export it sits under, nearest first. df names an NFS home
// by the user's own export path (172.27.5.33:/ice/ice_home/5/9/researcher) while quota names the parent export
// (172.27.5.33:/ice/ice_home), so an exact match alone misses it.
function quotaFor(quotas: Map<string, Limit>, device: string): Limit | undefined {
    for (let d = device; d; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') {
        const found = quotas.get(d);
        if (found) { return found; }
    }
    return undefined;
}

// The STORAGE_COMMAND output as one area per file system, in $HOME, $SCRATCH, $WORK, $PROJECT order. A quota is used
// where the host reports one; otherwise the area reads against its file system's size.
export function parseStorage(output: string): StorageArea[] {
    const sections: Section[] = [];
    const quotaLines: string[] = [];
    let mode: 'df' | 'lfs' | 'quota' | undefined;
    for (const line of output.split(/\r?\n/)) {
        const [, variable, path] = line.match(/^@@area (\w+) (.+)$/) ?? [];
        if (variable && path) { sections.push({ name: variable.toLowerCase(), path, lfs: [] }); mode = 'df'; continue; }
        if (line === '@@lfs') { mode = 'lfs'; continue; }
        if (line === '@@quota') { mode = 'quota'; continue; }
        const current = sections.at(-1);
        if (mode === 'df' && current && !current.df) { current.df = parseDfRow(line); }
        else if (mode === 'lfs' && current) { current.lfs.push(line); }
        else if (mode === 'quota') { quotaLines.push(line); }
    }

    const quotas = parseQuota(quotaLines);
    const mounts = new Set<string>();
    return sections.flatMap(({ name, path, df, lfs }): StorageArea[] => {
        // $WORK is often $HOME, and scratch folders often share one file system: list each file system once.
        if (!df || mounts.has(df.mount)) { return []; }
        mounts.add(df.mount);
        const lustre = parseLfs(lfs);
        if (lustre) { return [{ name, path, ...lustre, source: 'lfs' }]; }
        const quota = quotaFor(quotas, df.device);
        if (quota) { return [{ name, path, ...quota, source: 'quota' }]; }
        return [{ name, path, usedKib: df.usedKib, limitKib: df.usedKib + df.availKib, source: 'df' }];
    });
}
