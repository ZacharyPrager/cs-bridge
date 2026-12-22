import { before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { newSession, type SlurmSession } from '../models';
import { memoryFiles } from './memoryFiles';
import { initRunStore, readNodeDisk, resetLive, writeNodeDisk } from './runStore';
import { SlurmBackend } from './sessionSupport';
import { SshManager } from './sshSupport';
import { getNodeDiskViaSrun } from './slurmSupport';
import { NODE_DISK_COMMAND } from './storageParse';

const NODE_OUT = '@@area node /tmp\n/dev/sda3  1739516036 12164108 1727351928  1% /tmp\n';

before(async () => { await initRunStore(memoryFiles(), (err) => { throw err; }); });

const session = (over: Partial<SlurmSession> = {}): SlurmSession =>
    ({ ...newSession({ alias: 'delta', account: '', partition: 'cpu', rootFolder: '~', resources: { cores: 2, memoryMb: 4096, wallMinutes: 30 } }), jobId: '7887008', ...over });

type Call = { alias: string; command: string; batch: boolean };

function fakeSsh(t: TestContext, answer: () => Promise<string>): Call[] {
    const calls: Call[] = [];
    t.mock.method(SshManager, 'getInstance', () => ({
        runRemoteCommand: (alias: string, command: string, opts?: { batch?: boolean }) => {
            calls.push({ alias, command, batch: !!opts?.batch });
            return answer();
        },
    }) as never);
    return calls;
}

// refreshNodeDisk is private to the backend; the monitor calls it from each health check.
const refresh = (backend: SlurmBackend, s: SlurmSession, alive = () => true): Promise<void> =>
    (backend as unknown as { refreshNodeDisk(s: SlurmSession, alive: () => boolean): Promise<void> }).refreshNodeDisk(s, alive);
const backend = () => new SlurmBackend({} as never, () => ({}) as never);

test('getNodeDiskViaSrun runs df inside the job in batch mode and labels the reading node', async (t) => {
    const calls = fakeSsh(t, async () => NODE_OUT);
    const area = await getNodeDiskViaSrun(session());
    assert.deepEqual(area, { name: 'node', path: '/tmp', usedKib: 12164108, limitKib: 1739516036, source: 'node' });
    assert.deepEqual(calls, [{ alias: 'delta', command: `srun --jobid=7887008 --overlap --quiet --input none sh -c '${NODE_DISK_COMMAND}'`, batch: true }]);
});

test('NODE_DISK_COMMAND holds no single quote, so it stays one argument to sh -c', () => {
    assert.ok(!NODE_DISK_COMMAND.includes('\''));
});

test('getNodeDiskViaSrun returns undefined when df answers nothing', async (t) => {
    fakeSsh(t, async () => '@@area node /tmp\n');
    assert.equal(await getNodeDiskViaSrun(session()), undefined);
});

test('the node disk is read at most once a minute and saved for every window', async (t) => {
    const calls = fakeSsh(t, async () => NODE_OUT);
    const b = backend(), s = session();
    await refresh(b, s);
    await refresh(b, s);
    assert.equal(calls.length, 1);
    assert.equal(readNodeDisk(s.id)?.usedKib, 12164108);
});

test('a CyberShuttle host session is never read over SSH', async (t) => {
    const calls = fakeSsh(t, async () => NODE_OUT);
    await refresh(backend(), session({ clusterConfigId: 'cfg-1' }));
    assert.equal(calls.length, 0);
});

test('a failed read keeps the last reading, and a session that ended is not written', async (t) => {
    const s = session();
    writeNodeDisk(s.id, { name: 'node', path: '/tmp', usedKib: 1, limitKib: 2, source: 'node' });
    fakeSsh(t, async () => { throw new Error('srun: error: job 7887008 does not exist'); });
    await refresh(backend(), s);
    assert.equal(readNodeDisk(s.id)?.usedKib, 1);

    const ended = session();
    fakeSsh(t, async () => NODE_OUT);
    await refresh(backend(), ended, () => false);
    assert.equal(readNodeDisk(ended.id), undefined);
});

test('a new run starts without the last run\'s node disk', () => {
    const s = session();
    writeNodeDisk(s.id, { name: 'node', path: '/tmp', usedKib: 1, limitKib: 2, source: 'node' });
    resetLive(s.id);
    assert.equal(readNodeDisk(s.id), undefined);
});
