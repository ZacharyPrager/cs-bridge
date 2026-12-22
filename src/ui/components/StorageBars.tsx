import { type HostStorage, type StorageArea } from '@/models';
import { areaTitle, storageColor, usageText, usedPct } from '@/ui/logic/storage';
import { Row, Stack, Text, Spinner } from '@/ui/components/base';

export function StorageBar({ area }: { area: StorageArea }) {
    const pct = usedPct(area);
    const color = storageColor(pct);
    return (
        <div title={areaTitle(area)}>
            <Row gap={6}>
                <Text muted size={11} style={{ width: '48px', flexShrink: 0 }}>{area.name}</Text>
                <div style={{ flex: 1, minWidth: '32px', height: '4px', borderRadius: '2px', overflow: 'hidden', background: 'var(--vscode-scrollbarSlider-background)' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width .4s ease' }} />
                </div>
                {/* Fixed width so the bars of a host's areas line up. */}
                <Text size={11} muted={pct < 90} color={pct >= 90 ? color : undefined} style={{ width: '104px', flexShrink: 0, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{usageText(area)}</Text>
            </Row>
        </div>
    );
}

// One bar per storage area, colored by the room left. Nothing until the host's storage has been read.
export function StorageBars({ storage }: { storage?: HostStorage }) {
    if (!storage) { return null; }
    if (storage.phase === 'loading') {
        return <Row gap={6}><Spinner size={11} /><Text muted size={11}>Checking storage…</Text></Row>;
    }
    if (storage.phase === 'error') {
        return <Text size={11} color="var(--vscode-errorForeground)" title={storage.message} ellipsis block>Storage check failed: {storage.message}</Text>;
    }
    if (!storage.areas.length) { return <Text muted size={11}>No home or scratch folder found.</Text>; }
    return <Stack gap={3}>{storage.areas.map(area => <StorageBar key={area.name} area={area} />)}</Stack>;
}
