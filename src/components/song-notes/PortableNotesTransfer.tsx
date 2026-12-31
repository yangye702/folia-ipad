import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import { MAX_PLAYLIST_BYTES, MAX_PLAYLIST_ENTRIES } from '../../services/localFoliaPlaylist';
import { createSafeObjectUrl } from '../../utils/blobGuards';
import { SheetButton } from '../shared/Sheet';
import { importSongNotes, readAllSongNotesForExport } from './songNotesService';
import { serializeSongNotesFile, SONG_NOTES_FILE_EXTENSION } from './songNotesFile';
import { previewPortableNotes } from './portableNotes';

// Files picker and explicit confirmation for local references. Only a confirmed merge touches the notes database.
export function PortableNotesTransfer() {
    const { t } = useTranslation();
    const fileInput = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState<ReturnType<typeof previewPortableNotes> | null>(null);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const run = async (action: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        setMessage('');
        try {
            await action();
        } catch {
            setMessage(t('scratchpad.failed'));
        } finally {
            setBusy(false);
        }
    };
    const backup = () => run(async () => {
        const notes = await readAllSongNotesForExport();
        if (!notes) throw new Error('notes-read');
        const file = serializeSongNotesFile(notes, await getLocalSongs());
        const blob = new Blob([file.content], { type: 'application/json;charset=utf-8' });
        if (blob.size > MAX_PLAYLIST_BYTES || file.exportedCount > MAX_PLAYLIST_ENTRIES) throw new RangeError('notes-too-large');
        if (file.exportedCount) {
            const url = createSafeObjectUrl(blob);
            if (!url) throw new Error('notes-url');
            const link = document.createElement('a');
            link.href = url;
            link.download = 'Folia' + SONG_NOTES_FILE_EXTENSION;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        }
        setMessage(t('scratchpad.counts', { count: file.exportedCount, skipped: file.skippedCount }));
    });
    return (
        <div className="mt-3 border-t border-current/10 pt-3 text-sm">
            <p className="mb-2 text-[var(--st-t2)]">{t('scratchpad.localOnly')}</p>
            <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                void run(async () => {
                    if (file.size > MAX_PLAYLIST_BYTES) throw new RangeError('notes-too-large');
                    setPreview(previewPortableNotes(await file.text(), await getLocalSongs()));
                });
            }} />
            {preview ? (
                <>
                    <p className="mb-2">{t('scratchpad.counts', { count: preview.songs.length, skipped: preview.skipped })}</p>
                    <div className="flex flex-wrap gap-2">
                        <SheetButton disabled={busy} onClick={() => setPreview(null)}>{t('ui.cancel')}</SheetButton>
                        <SheetButton disabled={busy || !preview.songs.length} variant="primary" onClick={() => void run(async () => {
                            const result = await importSongNotes(preview);
                            if (!result.ok) throw new Error(result.error);
                            setPreview(null);
                            setMessage(t('scratchpad.merged', result.value));
                        })}>{t('scratchpad.merge')}</SheetButton>
                    </div>
                </>
            ) : (
                <div className="flex flex-wrap gap-2">
                    <SheetButton disabled={busy} onClick={() => fileInput.current?.click()}>{t('scratchpad.restore')}</SheetButton>
                    <SheetButton disabled={busy} onClick={() => void backup()}>{t('scratchpad.backup')}</SheetButton>
                </div>
            )}
            <p role="status" className="mt-2">{message}</p>
        </div>
    );
}
