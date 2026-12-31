import React, { useEffect, useState } from 'react';
import { collectToScratchpad, useScratchpadStore } from '../../../stores/useScratchpadStore';
import { CollectedSongs, type PlaylistAccess } from './CollectedSongs';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../types';
import { getPlaybackSongKey, isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { omni } from '../../../services/onlineMusic/omni';
import { useOnlineProviderAccountStore } from '../../../stores/useOnlineProviderAccountStore';
import Sheet, { SheetButton } from '../../shared/Sheet';
import { PortableSongNote } from '../../song-notes/PortableSongNote';
import { PortableNotesTransfer } from '../../song-notes/PortableNotesTransfer';
import { searchSongNoteKeys } from '../../song-notes/songNotesService';
import { useAllSongNotes } from '../../song-notes/useSongNotesStore';
import { recentPlayRecordsOf, watchRecentPlays } from '../home/explore/recentPlays';
import { groupPlaysByDay, mergeRecentPlays } from './historyDays';

// One touch-friendly sheet for the queue, the signed-in accounts' history and local song notes.
export type PortableScratchpadProps = PlaylistAccess & {
    currentSong: SongResult | null;
    playQueue: SongResult[];
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    onMoveBlock?: (indices: number[], target: number) => void;
    onSeek?: (at: number) => void;
    onClose: () => void;
};

const tabs = ['current', 'collected', 'queue', 'history', 'notes'] as const;
type Page = typeof tabs[number];
const matches = (song: SongResult, term: string) =>
    [song.name, ...(song.artists ?? []).map(artist => artist.name), song.album?.name].join(' ').toLocaleLowerCase().includes(term);

function useHistory() {
    const [, bump] = useState(0);
    useOnlineProviderAccountStore(state => state.accounts);
    useEffect(() => watchRecentPlays(() => bump(count => count + 1)), []);
    return mergeRecentPlays([
        recentPlayRecordsOf({ kind: 'local' }),
        ...omni.getProviderSummaries().map(provider => recentPlayRecordsOf({
            kind: 'online', providerId: provider.providerId, accountId: String(provider.user?.id ?? ''),
        })),
    ], play => getPlaybackSongKey(play.song));
}

export default function PortableScratchpad({ currentSong, playQueue, onPlaySong, onSeek, onMoveBlock, onClose, ...library }: PortableScratchpadProps) {
    const { t } = useTranslation();
    const expanded = useScratchpadStore(state => state.isExpanded);
    const [page, setPage] = useState<Page>(() => {
        const tab = useScratchpadStore.getState().tab;
        if (tab === 'notes') return 'collected';
        if (tab === 'comments') return isLocalPlaybackSong(currentSong) ? 'current' : 'history';
        return tab;
    });
    const [selected, setSelected] = useState<SongResult | null>(null);
    const [filter, setFilter] = useState('');
    const [hits, setHits] = useState<Set<string> | null>(null);
    const [picked, setPicked] = useState<number[]>([]);
    useEffect(() => setPicked([]), [playQueue, page, filter]);
    const move = (target: number) => {
        onMoveBlock?.(picked, target);
        setPicked([]);
    };
    const [limit, setLimit] = useState(50);
    const notes = useAllSongNotes(page === 'notes');
    const history = useHistory();
    const term = filter.trim().toLocaleLowerCase();
    const viewing = selected ?? currentSong;
    const active = Boolean(viewing && currentSong && getPlaybackSongKey(viewing) === getPlaybackSongKey(currentSong));
    const open = (next: Page, song: SongResult | null = null) => {
        setFilter('');
        setSelected(song);
        setPage(next);
        useScratchpadStore.getState().setTab(next === 'collected' ? 'notes' : next === 'current' || next === 'notes' ? 'comments' : next);
        setLimit(50);
    };
    const play = (song: SongResult) => {
        const queued = playQueue.find(item => getPlaybackSongKey(item) === getPlaybackSongKey(song));
        onPlaySong(queued ?? song, queued ? playQueue : [...playQueue, song]);
    };
    useEffect(() => {
        setHits(null);
        if (!term || page !== 'notes') return;
        let alive = true;
        const timer = window.setTimeout(() => {
            void searchSongNoteKeys(term).then(keys => { if (alive) setHits(keys); });
        }, 180);
        return () => { alive = false; window.clearTimeout(timer); };
    }, [term, page, notes.rows]);
    const collect = (songs: SongResult[]) => {
        if (songs.length && !collectToScratchpad(songs).unsaved) open('collected');
    };
    const row = (song: SongResult, id: string, detail?: string) => (
        <div key={id} className="flex items-center gap-2 border-b border-current/10 py-1">
            <button type="button" className="min-h-11 min-w-0 flex-1 text-left" onClick={() => play(song)}>
                <span className="block truncate text-sm font-semibold">{song.name}</span>
                <span className="block truncate text-xs text-[var(--st-t2)]">{detail || song.artists.map(artist => artist.name).join(', ') || song.album.name}</span>
            </button>
            <SheetButton onClick={() => collect([song])}>{t('scratchpad.collect')}</SheetButton>
            {isLocalPlaybackSong(song) && <SheetButton onClick={() => open('current', song)}>{t('scratchpad.current')}</SheetButton>}
        </div>
    );
    const queue = page === 'queue' ? playQueue.map((song, index) => ({ song, index })).filter(item => matches(item.song, term)) : [];
    const records = page === 'history' ? history.filter(item => matches(item.song, term)) : [];
    const results = notes.rows.filter(note => !term || hits?.has(note.key));
    const count = page === 'notes' ? results.length : page === 'queue' ? queue.length : records.length;
    return (
        <Sheet isOpen title={t('scratchpad.title')} onClose={onClose} size={expanded ? 'xl' : 'm'}>
            <div className="flex flex-wrap gap-1.5 pb-4">
                {tabs.map(tab => (
                    <SheetButton key={tab} aria-pressed={page === tab} variant={page === tab ? 'primary' : undefined} onClick={() => open(tab)}>
                        {t('scratchpad.' + tab)}
                    </SheetButton>
                ))}
                <SheetButton aria-pressed={expanded} onClick={() => useScratchpadStore.getState().setExpanded(!expanded)}>
                    {t(expanded ? 'scratchpad.collapseCanvas' : 'scratchpad.expandCanvas')}
                </SheetButton>
            </div>
            {page === 'current' ? (
                <>
                    {viewing && isLocalPlaybackSong(viewing) && <SheetButton onClick={() => collect([viewing])}>{t('scratchpad.collect')}</SheetButton>}
                    {selected && !active && <SheetButton onClick={() => open('current')}>{t('scratchpad.now')}</SheetButton>}
                    {viewing && isLocalPlaybackSong(viewing)
                        ? <PortableSongNote key={getPlaybackSongKey(viewing)} song={viewing} active={active} onSeek={onSeek} onPlay={() => play(viewing)} />
                        : <p className="text-sm">{t('scratchpad.select')}</p>}
                </>
            ) : (
                <>
                    <input type="search" aria-label={t('scratchpad.search')} placeholder={t('scratchpad.search')} value={filter}
                        onChange={event => { setFilter(event.target.value); setLimit(50); }}
                        className="mb-2 min-h-11 w-full rounded-full bg-[var(--st-fill)] px-4 text-base select-text" />
                    {page === 'collected' && <CollectedSongs {...library} play={play} playGroup={onPlaySong}
                        filtered={Boolean(term)} matches={song => matches(song, term)} />}
                    {page === 'queue' && !picked.length && queue.length > 0 && (
                        <SheetButton onClick={() => collect(queue.map(item => item.song))}>{t('scratchpad.collectScope')}</SheetButton>
                    )}
                    {page === 'queue' && picked.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pb-2">
                            <SheetButton onClick={() => collect(queue.filter(item => picked.includes(item.index)).map(item => item.song))}>
                                {t('scratchpad.collect')}
                            </SheetButton>
                            <SheetButton onClick={() => move(0)}>{t('scratchpad.first')}</SheetButton>
                            <SheetButton onClick={() => move(playQueue.length)}>{t('scratchpad.last')}</SheetButton>
                            <SheetButton onClick={() => setPicked([])}>{t('ui.cancel')}</SheetButton>
                        </div>
                    )}
                    {page === 'queue' && queue.slice(0, limit).map(({ song, index }) => (
                        <div key={index} className="flex items-center gap-1.5">
                            {onMoveBlock && (
                                <label className="grid h-11 w-11 shrink-0 place-items-center">
                                    <input type="checkbox" checked={picked.includes(index)} className="size-5"
                                        aria-label={t('scratchpad.choose', { name: song.name })}
                                        onChange={event => setPicked(event.target.checked ? [...picked, index] : picked.filter(i => i !== index))} />
                                </label>
                            )}
                            <div className="min-w-0 flex-1">{row(song, String(index))}</div>
                            {picked.length > 0 && !picked.includes(index) && (
                                <SheetButton onClick={() => move(index - picked.filter(i => i < index).length)}>{t('scratchpad.before')}</SheetButton>
                            )}
                        </div>
                    ))}
                    {page === 'history' && groupPlaysByDay(records.slice(0, limit), Date.now()).map(day => (
                        <section key={day.start}>
                            <h3 className="mt-3 text-xs font-semibold text-[var(--st-t2)]">{new Date(day.start).toLocaleDateString()}</h3>
                            {day.plays.map(item => row(item.song, getPlaybackSongKey(item.song), new Date(item.at).toLocaleTimeString()))}
                        </section>
                    ))}
                    {page === 'notes' && results.slice(0, limit).map(note => row(note.song, note.key, [
                        ...note.tags.map(key => '#' + (notes.tags.find(tag => tag.key === key)?.name ?? key)), note.latestComment?.text,
                    ].join(' ')))}
                    {page !== 'collected' && count === 0 && <p className="py-4 text-center text-sm text-[var(--st-t2)]">{t('scratchpad.empty')}</p>}
                    {count > limit && <SheetButton onClick={() => setLimit(limit + 50)}>{t('scratchpad.more')}</SheetButton>}
                    {page === 'notes' && <PortableNotesTransfer />}
                </>
            )}
        </Sheet>
    );
}
