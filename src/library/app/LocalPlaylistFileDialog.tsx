import React, { useEffect } from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import Sheet, { SheetButton } from '../../components/shared/Sheet';
import type { LocalPlaylist } from '../../types';
import type { LocalPlaylistPreview } from '../../services/localPlaylistFileService';

// One dialog host shared by all library layouts. The service receives a write
// decision only after the listener has inspected the matches and chosen a target.
type ImportChoice = { kind: 'create' } | { kind: 'merge'; id: string };
type ExportChoice = 'json' | 'm3u8';
type Request =
    | { mode: 'import'; preview: LocalPlaylistPreview; targets: LocalPlaylist[]; decide: (value: ImportChoice | null) => void }
    | { mode: 'export'; playlist: LocalPlaylist; missing: number; decide: (value: ExportChoice | null) => void };

const useDialog = create<{ request: Request | null }>(() => ({ request: null }));
let mounted = false;

function show(request: Request) {
    if (!mounted || useDialog.getState().request) return request.decide(null);
    useDialog.setState({ request });
}

export function choosePlaylistTarget(preview: LocalPlaylistPreview, playlists: LocalPlaylist[]) {
    const targets = playlists.filter(p => preview.favorite ? p.isFavorite : !p.isFavorite && p.name === preview.name);
    return new Promise<ImportChoice | null>(decide => show({ mode: 'import', preview, targets, decide }));
}

export function choosePlaylistFormat(playlist: LocalPlaylist, missing: number) {
    return new Promise<ExportChoice | null>(decide => show({ mode: 'export', playlist, missing, decide }));
}

const cancel = () => {
    useDialog.getState().request?.decide(null);
    useDialog.setState({ request: null });
};

export function LocalPlaylistFileDialog() {
    const { t } = useTranslation();
    const request = useDialog(state => state.request);
    useEffect(() => {
        mounted = true;
        return () => { mounted = false; cancel(); };
    }, []);
    if (!request) return null;
    const dismiss = () => useDialog.setState({ request: null });
    const closeButton = <SheetButton onClick={cancel}>{t('ui.cancel')}</SheetButton>;
    if (request.mode === 'export') {
        const choose = (value: ExportChoice) => { request.decide(value); dismiss(); };
        const count = request.playlist.songIds.length - request.missing;
        return (
            <Sheet isOpen title={t('localMusic.exportPlaylist')} onClose={cancel} size="s" footer={closeButton}>
                <div className="flex flex-col gap-3 text-sm">
                    <p className="break-words font-semibold">{request.playlist.name}</p>
                    <p>{t('localMusic.playlistFileCounts', { count, skipped: request.missing })}</p>
                    <p>{t('localMusic.playlistOnlyReferences')}</p>
                    <SheetButton disabled={!count} variant="primary" onClick={() => choose('m3u8')}>M3U8</SheetButton>
                    <SheetButton disabled={!count} onClick={() => choose('json')}>Folia JSON</SheetButton>
                </div>
            </Sheet>
        );
    }
    const { preview, targets } = request;
    const examples = [...preview.unmatchedPaths, ...preview.ambiguousPaths].filter(Boolean).slice(0, 5);
    const count = preview.matchedSongIds.length;
    const skipped = preview.unmatchedPaths.length + preview.ambiguousPaths.length + preview.skippedSources;
    const choose = (value: ImportChoice) => { request.decide(value); dismiss(); };
    return (
        <Sheet isOpen title={t('localMusic.importPlaylist')} onClose={cancel} size="s" footer={closeButton}>
            <div className="flex flex-col gap-3 text-sm">
                <p className="break-words font-semibold">{preview.name}</p>
                <p>{t('localMusic.playlistFileCounts', { count, skipped })}</p>
                <p>{t('localMusic.playlistOnlyReferences')}</p>
                {preview.skippedSources > 0 && <p>{t('localMusic.playlistOtherSources', { count: preview.skippedSources })}</p>}
                {examples.length > 0 && (
                    <div className="break-words text-xs text-[var(--st-t2)]">
                        {t('localMusic.playlistSkippedExamples')}
                        <ul>{examples.map((title, i) => <li key={i}>{title.slice(0, 120)}</li>)}</ul>
                    </div>
                )}
                {count === 0 ? <p>{t('localMusic.playlistImportNoMatches')}</p> : (
                    <>
                        <SheetButton variant="primary" onClick={() => choose({ kind: 'create' })}>{t('localMusic.playlistCreateCopy')}</SheetButton>
                        {targets.map((target, i) => (
                            <SheetButton key={target.id} onClick={() => choose({ kind: 'merge', id: target.id })}>
                                {t('localMusic.playlistMerge', { name: target.name, count: target.songIds.length })}
                                {targets.length > 1 && ' #' + (i + 1)}
                            </SheetButton>
                        ))}
                    </>
                )}
            </div>
        </Sheet>
    );
}
