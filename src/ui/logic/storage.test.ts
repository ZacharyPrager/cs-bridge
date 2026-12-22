import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StorageArea } from '@/models';
import { areaTitle, freeText, humanSize, storageColor, usageText, usedPct } from './storage';

const area = (usedKib: number, limitKib: number, source: StorageArea['source'] = 'quota'): StorageArea =>
    ({ name: 'home', path: '/home/researcher', usedKib, limitKib, source });

test('usedPct caps at 100 and reads an unknown limit as full', () => {
    assert.equal(usedPct(area(25, 100)), 25);
    assert.equal(usedPct(area(150, 100)), 100);
    assert.equal(usedPct(area(5, 0)), 100);
});

test('storageColor turns yellow at 75% used and red at 90%', () => {
    assert.equal(storageColor(74.9), 'var(--vscode-charts-green)');
    assert.equal(storageColor(75), 'var(--vscode-charts-yellow)');
    assert.equal(storageColor(89.9), 'var(--vscode-charts-yellow)');
    assert.equal(storageColor(90), 'var(--vscode-charts-red)');
});

test('humanSize adds terabytes and petabytes above humanKib', () => {
    assert.equal(humanSize(512), '512 KB');
    assert.equal(humanSize(50 * 1024 ** 2), '50.0 GB');
    assert.equal(humanSize(10 * 1024 ** 3), '10.0 TB');
    assert.equal(humanSize(1.2 * 1024 ** 4), '1.2 PB');
});

test('freeText says how much room is left, or how far over the quota', () => {
    assert.equal(freeText(area(20 * 1024 ** 2, 50 * 1024 ** 2)), '30.0 GB free');
    assert.equal(freeText(area(52 * 1024 ** 2, 50 * 1024 ** 2)), '2.0 GB over');
});

test('usageText shows used and total, the unit once when they share it', () => {
    assert.equal(usageText(area(27.1 * 1024 ** 2, 30 * 1024 ** 2)), '27.1 / 30.0 GB');
    assert.equal(usageText(area(0.9 * 1024 ** 3, 1.6 * 1024 ** 3)), '921.6 GB / 1.6 TB');
    assert.equal(usageText(area(31 * 1024 ** 2, 30 * 1024 ** 2)), '31.0 / 30.0 GB');
});

test('areaTitle names the limit a bar is measured against and the room left', () => {
    assert.equal(areaTitle(area(25 * 1024 ** 2, 100 * 1024 ** 2)), '/home/researcher: 25.0 GB of 100.0 GB used (25% of your quota), 75.0 GB free');
    assert.match(areaTitle(area(1, 4, 'df')), /of the file system \(no quota reported for you\)\), 3 KB free$/);
    assert.match(areaTitle(area(1, 4, 'node')), /of the compute node's disk, shared with other jobs on the node\), 3 KB free$/);
});
