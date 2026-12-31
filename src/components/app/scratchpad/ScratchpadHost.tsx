import React from 'react';
import { useScratchpadStore } from '../../../stores/useScratchpadStore';
import type { PortableScratchpadProps } from './PortableScratchpad';

// The same sheet is reachable without starting playback, from the queue and via a hardware keyboard.
const Scratchpad = React.lazy(() => import('./PortableScratchpad'));

export default function ScratchpadHost(props: Omit<PortableScratchpadProps, 'onClose'>) {
    const open = useScratchpadStore(state => state.isOpen);
    if (!open) return null;
    return (
        <React.Suspense fallback={null}>
            <Scratchpad {...props} onClose={() => useScratchpadStore.getState().setOpen(false)} />
        </React.Suspense>
    );
}
