import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, X } from 'lucide-react';
import type { LocalPlaylist, LocalSong, SongResult } from '../../../types';
import { groupScratchpadEntries, useScratchpadStore } from '../../../stores/useScratchpadStore';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { addSongsToLocalPlaylist, createLocalPlaylist } from '../../../services/localPlaylistService';
import { isQueueSongPlayable } from '../playback/playableSong';
import { SheetButton } from '../../shared/Sheet';

// Display each source separately. Only an explicit action on a local group writes a playlist.
export type PlaylistAccess = {
    localSongs: LocalSong[];
    localPlaylists: LocalPlaylist[];
    refreshPlaylists: () => Promise<void>;
};

function SaveGroup({ songs, localPlaylists, refreshPlaylists }: Pick<PlaylistAccess, 'localPlaylists' | 'refreshPlaylists'> & { songs: LocalSong[] }) {
    const { t } = useTranslation();
    const [target, setTarget] = useState('');
    const [name, setName] = useState('');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const save = async () => {
        if (!songs.length || saving || (!target && !name.trim())) return;
        setSaving(true);
        try {
            const list = target ? await addSongsToLocalPlaylist(target, songs) : await createLocalPlaylist(name.trim(), songs);
            if (!list) throw new Error('Missing local playlist');
            await refreshPlaylists();
            setTarget(list.id);
            setName('');
            setMessage(t('scratchpad.saved', { name: list.name }));
        } catch (error) {
            console.warn('[Scratchpad] Local playlist save failed', error);
            setMessage(t('scratchpad.playlistFailed'));
        } finally {
            setSaving(false);
        }
    };
    return (
        <details className="min-w-0">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t('scratchpad.addGroupToPlaylist')}</summary>
            <div className="flex flex-wrap gap-2 pb-2">
                <select aria-label={t('scratchpad.playlistTarget')} className="min-h-11 w-full rounded-xl bg-[var(--st-fill)] px-3 text-base"
                    value={target} disabled={saving} onChange={event => { setTarget(event.target.value); setMessage(''); }}>
                    <option value="">{t('scratchpad.newPlaylist')}</option>
                    {localPlaylists.filter(list => !list.isFavorite).map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
                </select>
                {!target && <input className="min-h-11 min-w-0 flex-1 select-text rounded-xl bg-[var(--st-fill)] px-3 text-base"
                    aria-label={t('localMusic.enterPlaylistName')} placeholder={t('localMusic.enterPlaylistName')}
                    disabled={saving} value={name} onChange={event => setName(event.target.value)} />}
                <SheetButton variant="primary" disabled={saving || !songs.length || (!target && !name.trim())}
                    onClick={() => void save()}>{t('scratchpad.save')}</SheetButton>
            </div>
            {message && <p role="status" className="pb-2 text-sm">{message}</p>}
        </details>
    );
}

type Props = PlaylistAccess & {
    play: (song: SongResult) => void;
    playGroup: (song: SongResult, queue: SongResult[]) => void;
    matches: (song: SongResult) => boolean;
    filtered: boolean;
};

export function CollectedSongs({ localSongs, localPlaylists, refreshPlaylists, play, playGroup, matches, filtered }: Props) {
    const { t } = useTranslation();
    const entries = useScratchpadStore(state => state.entries);
    const move = useScratchpadStore(state => state.move);
    const remove = useScratchpadStore(state => state.remove);
    const [limit, setLimit] = useState(50);
    const byId = useMemo(() => new Map(localSongs.map(song => [song.id, song])), [localSongs]);
    const resolve = (song: SongResult) => isLocalPlaybackSong(song) ? byId.get(song.localRef?.songId) : undefined;
    const groups = groupScratchpadEntries(entries.filter(entry => matches(entry.song)));
    return (
        <div className="space-y-3">
            <p className="text-sm text-[var(--st-t2)]">{groups.length ? t('scratchpad.hint') : t('scratchpad.empty')}</p>
            {groups.map(group => {
                const local = group.key === 'local';
                const songs = group.entries.map(entry => entry.song);
                const records = songs.map(resolve).filter((record): record is LocalSong => Boolean(record));
                const playable = songs.filter(song => (!local || resolve(song)) && isQueueSongPlayable(song));
                const source = local ? t('scratchpad.sourceLocal') : group.key.replace(/^online:/, '');
                return (
                    <section key={group.key} className="min-w-0 border-t border-current/10 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold">{source} · {songs.length}</h3>
                            <SheetButton disabled={!playable.length} onClick={() => playGroup(playable[0], playable)}>
                                {t('scratchpad.replaceQueue')}
                            </SheetButton>
                        </div>
                        {local && !filtered && records.length === songs.length && (
                            <SaveGroup songs={records} localPlaylists={localPlaylists} refreshPlaylists={refreshPlaylists} />
                        )}
                        {group.entries.slice(0, limit).map(({ key, song, origin }, index) => {
                            const missing = local && !resolve(song);
                            return (
                                <div key={key} className="flex items-center border-b border-current/10">
                                    <button type="button" className="min-h-12 min-w-0 flex-1 py-2 text-left disabled:opacity-50"
                                        disabled={missing || !isQueueSongPlayable(song)} onClick={() => play(song)}>
                                        <span className="block truncate text-sm font-semibold">{song.name}</span>
                                        <span className="block truncate text-xs text-[var(--st-t2)]">
                                            {missing ? t('scratchpad.unavailable') : origin?.label || song.artists?.map(artist => artist.name).join(', ')}
                                        </span>
                                    </button>
                                    {!filtered && <button type="button" aria-label={t('scratchpad.first') + ' · ' + song.name}
                                        disabled={!index} className="grid size-11 place-items-center disabled:opacity-25"
                                        onClick={() => move(group.key, [key], 0)}><ArrowUp size={16} /></button>}
                                    <button type="button" className="grid size-11 place-items-center"
                                        aria-label={t('scratchpad.remove') + ' · ' + song.name}
                                        onClick={() => remove([key])}><X size={17} /></button>
                                </div>
                            );
                        })}
                        {songs.length > limit && <SheetButton onClick={() => setLimit(limit + 50)}>{t('scratchpad.more')}</SheetButton>}
                    </section>
                );
            })}
        </div>
    );
}
