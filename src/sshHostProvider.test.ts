import * as vscode from 'vscode';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { HostStorage, SshHost } from './models';
import { SshHostProvider } from './sshHostProvider';
import { SshManager } from './modules/sshSupport';
import { sleep } from './modules/util';

const DF_HOME = '@@area home /home/researcher\nnfs01:/export/home  1000000  250000  750000  25% /home\n@@quota\n';
const HOSTS: SshHost[] = [
    { alias: 'delta', source: 'user' },
    { alias: 'anvil', source: 'user' },
    { alias: 'cs-cluster', source: 'cybershuttle' },
];

type Call = { alias: string; batch: boolean };

// A stand-in SshManager: shells is the hosts this window holds a shell to; answer decides each command's output.
function fakeSsh(t: TestContext, shells: string[], answer: (alias: string) => Promise<string>): Call[] {
    const calls: Call[] = [];
    t.mock.method(SshManager, 'getInstance', () => ({
        getMergedHosts: () => HOSTS,
        hasShell: (alias: string) => shells.includes(alias),
        cyberShuttleHosts: [],
        runRemoteCommand: (alias: string, _command: string, opts?: { batch?: boolean }) => {
            calls.push({ alias, batch: !!opts?.batch });
            return answer(alias);
        },
    }) as never);
    return calls;
}

function provider() {
    const p = new SshHostProvider({ fsPath: '/ext' } as vscode.Uri, { clusterConfigs: async () => [] });
    const view = p as unknown as {
        storage: Map<string, HostStorage>;
        handlers: { checkStorage(m: { command: 'checkStorage'; alias: string }): void };
    };
    return { p, storage: view.storage, check: (alias: string) => view.handlers.checkStorage({ command: 'checkStorage', alias }) };
}

async function settled(storage: Map<string, HostStorage>, alias: string): Promise<HostStorage | undefined> {
    for (let i = 0; i < 50 && storage.get(alias)?.phase === 'loading'; i++) { await sleep(5); }
    return storage.get(alias);
}

test('Check Storage reads the host interactively and keeps the reading', async (t) => {
    const calls = fakeSsh(t, [], async () => DF_HOME);
    const { storage, check } = provider();
    check('delta');
    assert.equal(storage.get('delta')?.phase, 'loading');
    const got = await settled(storage, 'delta');
    assert.equal(got?.phase, 'ready');
    assert.deepEqual(got?.phase === 'ready' && got.areas.map(a => a.name), ['home']);
    assert.deepEqual(calls, [{ alias: 'delta', batch: false }]); // a user's click may sign in
});

test('Check Storage shows a failed read as an error', async (t) => {
    fakeSsh(t, [], async () => { throw new Error('exit 255: ssh connection closed'); });
    const { storage, check } = provider();
    check('delta');
    const got = await settled(storage, 'delta');
    assert.deepEqual(got, { phase: 'error', message: 'exit 255: ssh connection closed' });
});

test('a second Check Storage while one is reading sends no second command', async (t) => {
    const calls = fakeSsh(t, [], async () => { await sleep(20); return DF_HOME; });
    const { storage, check } = provider();
    check('delta');
    check('delta');
    await settled(storage, 'delta');
    assert.equal(calls.length, 1);
});

test('refresh reads only hosts this window already has a shell to, in batch mode, never a CyberShuttle host', async (t) => {
    const calls = fakeSsh(t, ['delta', 'cs-cluster'], async () => DF_HOME);
    const { p, storage } = provider();
    await p.refreshSshHosts();
    await settled(storage, 'delta');
    assert.deepEqual(calls, [{ alias: 'delta', batch: true }]); // anvil has no shell: no login is raised
    assert.equal(storage.has('anvil'), false);
});

test('a failed background read keeps the last reading instead of showing an error', async (t) => {
    let fail = false;
    fakeSsh(t, ['delta'], async () => { if (fail) { throw new Error('exit 255'); } return DF_HOME; });
    const { p, storage } = provider();
    await p.refreshSshHosts();
    const first = await settled(storage, 'delta');
    assert.equal(first?.phase, 'ready');
    fail = true;
    await p.refreshSshHosts();
    await sleep(20);
    assert.deepEqual(storage.get('delta'), first);
});
