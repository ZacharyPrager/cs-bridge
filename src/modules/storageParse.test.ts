import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NODE_DISK_COMMAND, STORAGE_COMMAND, parseStorage } from './storageParse';

const QUOTA_HEADER = [
    'Disk quotas for user researcher (uid 41237):',
    '     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace',
];

test('parseStorage reads an NFS home against its quota -w row, matched by df device', () => {
    const out = [
        '@@area HOME /home/researcher',
        'nfs01:/export/home  209715200000  22020096  187695104000  1% /home',
        '@@quota',
        ...QUOTA_HEADER,
        'nfs01:/export/home 22020096  52428800 57671680           161230       0       0',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [
        { name: 'home', path: '/home/researcher', usedKib: 22020096, limitKib: 52428800, source: 'quota' },
    ]);
});

test('parseStorage prefers lfs quota on Lustre, and reads a starred count over its soft limit', () => {
    const out = [
        '@@area SCRATCH /scratch/researcher',
        '10.1.0.1@o2ib:/scratch  4398046511104  3298534883328  1099511627776  75% /scratch',
        '@@lfs',
        '/scratch/researcher 1073741824* 1048576000 2097152000       -  120000       0       0       -',
        '@@quota',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [
        { name: 'scratch', path: '/scratch/researcher', usedKib: 1073741824, limitKib: 1048576000, source: 'lfs' },
    ]);
});

test('parseStorage reads lfs counts wrapped under a long mount point and a hard-limit-only quota', () => {
    const out = [
        '@@area WORK /work/hdd/bbka/researcher',
        'mgs@tcp:/work/hdd  9000000000  4000000000  5000000000  45% /work/hdd',
        '@@lfs',
        '/work/hdd/bbka/researcher',
        '                 5242880       0 10485760       -    3000       0       0       -',
        '@@quota',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [
        { name: 'work', path: '/work/hdd/bbka/researcher', usedKib: 5242880, limitKib: 10485760, source: 'lfs' },
    ]);
});

test('parseStorage falls back to the file system size when the host reports no quota', () => {
    const out = [
        '@@area HOME /home/researcher',
        '/dev/sda2  1000000  250000  750000  25% /',
        '@@quota',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [
        { name: 'home', path: '/home/researcher', usedKib: 250000, limitKib: 1000000, source: 'df' },
    ]);
});

test('parseStorage treats a zero quota and zero limit as no quota', () => {
    const out = [
        '@@area SCRATCH /scratch/researcher',
        'nfs02:/scratch  8000000  2000000  6000000  25% /scratch',
        '@@quota',
        ...QUOTA_HEADER,
        'nfs02:/scratch  1500000  0  0  2000  0  0',
    ].join('\n');
    assert.equal(parseStorage(out)[0]?.source, 'df');
});

test('parseStorage lists each file system once, in variable order', () => {
    const out = [
        '@@area HOME /home/researcher',
        'nfs01:/export/home  52428800  22020096  30408704  43% /home',
        '@@area WORK /home/researcher/work',
        'nfs01:/export/home  52428800  22020096  30408704  43% /home',
        '@@area SCRATCH /scratch/researcher',
        'mgs@tcp:/scratch  4000000  1000000  3000000  25% /scratch',
        '@@quota',
    ].join('\n');
    assert.deepEqual(parseStorage(out).map(a => a.name), ['home', 'scratch']);
});

test('parseStorage matches a home under its parent NFS export, and Lustre scratch, as PACE ICE reports them', () => {
    const out = [
        '@@area home /home/hice1/researcher',
        '172.27.5.33:/ice/ice_home/5/9/researcher 88583700480 42352120544 46231579936      48% /home/hice1/researcher',
        '@@area scratch /storage/ice1/5/9/researcher',
        '172.27.64.26@o2ib,172.27.68.89@o2ib:172.27.64.27@o2ib,172.27.68.90@o2ib:/ice1 4652913866400 297898636280 4125274350992       7% /storage/ice1',
        '@@lfs',
        '/storage/ice1/5/9/researcher 43159704  314572800 314572800       -  208847  1000000 1000000       -',
        '@@quota',
        'Disk quotas for user researcher (uid 3718359): ',
        '     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace',
        '172.27.5.33:/ice/ice_home 28261952  31457280 31457280           71914  4294967295 4294967295        ',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [
        { name: 'home', path: '/home/hice1/researcher', usedKib: 28261952, limitKib: 31457280, source: 'quota' },
        { name: 'scratch', path: '/storage/ice1/5/9/researcher', usedKib: 43159704, limitKib: 314572800, source: 'lfs' },
    ]);
});

test('parseStorage does not match a quota row that only shares a name prefix', () => {
    const out = [
        '@@area home /home/researcher',
        'nfs01:/export/home2/researcher  1000000  250000  750000  25% /home',
        '@@quota',
        'nfs01:/export/home  100  200  300',
    ].join('\n');
    assert.equal(parseStorage(out)[0]?.source, 'df');
});

test('parseStorage reads a scratch folder linked into home as its own area', () => {
    const out = [
        '@@area home /home/hice1/researcher',
        'nfs-ice:/home/hice1  31457280  9437184  22020096  30% /home/hice1',
        '@@area scratch /storage/ice1/5/9/researcher',
        'ice1:/storage/ice1  314572800  104857600  209715200  34% /storage/ice1',
        '@@quota',
    ].join('\n');
    assert.deepEqual(parseStorage(out).map(a => [a.name, a.path]), [['home', '/home/hice1/researcher'], ['scratch', '/storage/ice1/5/9/researcher']]);
});

test('NODE_DISK_COMMAND output reads as one area for the compute node /tmp', () => {
    assert.match(NODE_DISK_COMMAND, /^echo "@@area node \/tmp"; timeout 10 df -Pk \/tmp/);
    const out = '@@area node /tmp\n/dev/sda3  1855189760  31457280  1823732480  2% /tmp\n';
    assert.deepEqual(parseStorage(out), [{ name: 'node', path: '/tmp', usedKib: 31457280, limitKib: 1855189760, source: 'df' }]);
});

test('every storage tool runs under a time limit, so a hung mount cannot hold the host shell', () => {
    for (const tool of ['df -Pk', 'stat -f', 'lfs quota', 'quota -w']) {
        assert.ok(STORAGE_COMMAND.includes(`timeout 10 ${tool}`), tool);
    }
});

test('parseStorage skips the banner a site prints before srun output, as PACE ICE does', () => {
    const out = [
        '---------------------------------------',
        'Begin Slurm Prolog: Dec-22-2026 15:50:09',
        'Job ID:    7887008',
        '---------------------------------------',
        '@@area node /tmp',
        '/dev/mapper/sysvg-scratch  1739516036 12164108 1727351928       1% /tmp',
    ].join('\n');
    assert.deepEqual(parseStorage(out), [{ name: 'node', path: '/tmp', usedKib: 12164108, limitKib: 1739516036, source: 'df' }]);
});

test('parseStorage skips an area whose df failed and returns [] for empty output', () => {
    assert.deepEqual(parseStorage('@@area SCRATCH /scratch/gone\n@@quota\n'), []);
    assert.deepEqual(parseStorage(''), []);
});
