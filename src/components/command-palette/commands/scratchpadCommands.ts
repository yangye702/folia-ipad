import { NotebookPen } from 'lucide-react';
import type { CommandPaletteCommand } from '../types';
import { createToggleCommand } from '../commandFactories';
import { collectToScratchpad, toggleScratchpad } from '../../../stores/useScratchpadStore';
import { isStagePlaybackSong } from '../../../utils/appPlaybackGuards';
import { selectDisplaySong, usePlaybackStore } from '../../../stores/usePlaybackStore';

// The player and library share the scratchpad and the command palette owns its shortcuts.
export const scratchpadCommands: CommandPaletteCommand[] = [
    createToggleCommand(
        'scratchpad-toggle',
        'panel',
        'Open or close the scratchpad',
        'Slide out the scratchpad: songs to hear or sort out later',
        ['scratchpad', 'later', 'listen later', 'notebook', '速记簿', '稍后再听', '暂存', '记事本'],
        () => toggleScratchpad(),
        { icon: NotebookPen, openHotkey: { key: 'j', ctrl: true }, executeShortcut: 'j' },
    ),
    createToggleCommand(
        'scratchpad-collect-current',
        'playback',
        'Jot the current song into the scratchpad',
        'Keep this song for later without touching the queue',
        ['scratchpad', 'later', 'jot', 'save for later', '速记簿', '稍后再听', '记下', '暂存'],
        () => {
            // 屏幕上的那首：自动混音过渡中 currentSong 已经是淡入的下一首，记下的应该是听得见、看得见的这首。
            const song = selectDisplaySong(usePlaybackStore.getState());
            if (song && !isStagePlaybackSong(song)) collectToScratchpad([song]);
        },
        {
            icon: NotebookPen,
            executeShortcut: 's',
            isAvailable: context => (context ? Boolean(context.shared.currentSong && !isStagePlaybackSong(context.shared.currentSong)) : true),
        },
    ),
];
