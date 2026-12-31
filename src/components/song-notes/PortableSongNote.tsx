import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { currentTime } from '../../stores/motionSignals';
import { SheetButton } from '../shared/Sheet';
import { formatNoteAt, sortComments, SONG_NOTE_MAX_TAG_LENGTH, SONG_NOTE_MAX_TEXT } from './songNotesModel';
import { addSongComment, addSongTag, deleteSongComment, editSongComment, removeSongTag, type SongNoteResult } from './songNotesService';
import { useSongNote, useSongNotesStore, useSongNoteTags } from './useSongNotesStore';

// A draft stays with the song when playback advances. Only the playing song can stamp or seek the audio clock.
type Props = { song: SongResult; active: boolean; onSeek?: (at: number) => void; onPlay: () => void };
const field = 'w-full min-w-0 rounded-2xl bg-[var(--st-fill)] px-3 py-2 text-base select-text';
export function PortableSongNote({ song, active, onSeek, onPlay }: Props) {
    const { t } = useTranslation();
    const key = getPlaybackSongKey(song);
    const { row, comments } = useSongNote(key);
    const tags = useSongNoteTags();
    const { drafts, setDraft, sort, setSort } = useSongNotesStore();
    const [tag, setTag] = useState('');
    const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
    const [deleting, setDeleting] = useState('');
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const write = async (action: () => Promise<SongNoteResult<unknown>>, done?: () => void) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        try {
            const result = await action();
            if (result.ok) done?.();
            else setFailed(true);
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };
    const draft = drafts[key] ?? '';
    const post = (at?: number) => void write(() => addSongComment(song, { text: draft, at }), () => setDraft(key, ''));
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate font-semibold">{song.name}</h3>
                {!active && <SheetButton onClick={onPlay}>{t('scratchpad.play')}</SheetButton>}
            </div>
            <div className="flex flex-wrap gap-1">
                {row?.tags.map(id => (
                    <SheetButton key={id} disabled={busy} aria-label={t('scratchpad.removeTag', { name: tags.get(id)?.name ?? id })}
                        onClick={() => void write(() => removeSongTag(key, id))}>
                        #{tags.get(id)?.name ?? id} ×
                    </SheetButton>
                ))}
            </div>
            <div className="flex gap-2">
                <input aria-label={t('scratchpad.tag')} placeholder={t('scratchpad.tag')} maxLength={SONG_NOTE_MAX_TAG_LENGTH}
                    className={field} value={tag} disabled={busy} onChange={event => setTag(event.target.value)} />
                <SheetButton disabled={busy || !tag.trim()} onClick={() => void write(() => addSongTag(song, tag), () => setTag(''))}>
                    {t('scratchpad.addTag')}
                </SheetButton>
            </div>
            <textarea rows={2} className={field} maxLength={SONG_NOTE_MAX_TEXT} placeholder={t('scratchpad.write')} aria-label={t('scratchpad.write')}
                value={draft} disabled={busy} onChange={event => setDraft(key, event.target.value)} />
            <div className="flex flex-wrap gap-2">
                <SheetButton variant="primary" disabled={busy || !draft.trim()} onClick={() => post()}>{t('scratchpad.save')}</SheetButton>
                {active && <SheetButton disabled={busy} onClick={() => post(currentTime.get())}>{t('scratchpad.stamp')}</SheetButton>}
                {comments.length > 1 && (
                    <SheetButton onClick={() => setSort(sort === 'written' ? 'timeline' : 'written')}>
                        {t(sort === 'written' ? 'scratchpad.timeline' : 'scratchpad.written')}
                    </SheetButton>
                )}
            </div>
            {failed && <p role="alert">{t('scratchpad.failed')}</p>}
            {sortComments(comments, sort).map(comment => (
                <div key={comment.id} className="space-y-2 border-t border-current/10 pt-2 text-sm">
                    {comment.at !== undefined && (
                        <SheetButton disabled={!active || !onSeek} onClick={() => onSeek?.(comment.at!)}>
                            {formatNoteAt(comment.at)}
                        </SheetButton>
                    )}
                    {editing?.id === comment.id ? (
                        <>
                            <textarea aria-label={t('scratchpad.edit')} className={field} maxLength={SONG_NOTE_MAX_TEXT}
                                value={editing.text} onChange={event => setEditing({ ...editing, text: event.target.value })} />
                            <SheetButton onClick={() => setEditing(null)}>{t('ui.cancel')}</SheetButton>
                            <SheetButton disabled={busy || !editing.text.trim()} onClick={() => void write(() => editSongComment(comment.id, editing.text), () => setEditing(null))}>
                                {t('scratchpad.save')}
                            </SheetButton>
                        </>
                    ) : (
                        <>
                            <p className="whitespace-pre-wrap break-words select-text">{comment.text}</p>
                            {deleting === comment.id ? (
                                <>
                                    <SheetButton onClick={() => setDeleting('')}>{t('ui.cancel')}</SheetButton>
                                    <SheetButton disabled={busy} variant="danger" onClick={() => void write(() => deleteSongComment(comment.id), () => setDeleting(''))}>
                                        {t('scratchpad.confirmDelete')}
                                    </SheetButton>
                                </>
                            ) : (
                                <>
                                    <SheetButton onClick={() => setEditing({ id: comment.id, text: comment.text })}>{t('scratchpad.edit')}</SheetButton>
                                    <SheetButton onClick={() => setDeleting(comment.id)}>{t('scratchpad.delete')}</SheetButton>
                                </>
                            )}
                        </>
                    )}
                </div>
            ))}
        </div>
    );
}
