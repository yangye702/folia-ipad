import type { LocalSong } from '../types';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '../types/localLibrary';
import { followEntityRedirect } from '../utils/localLibraryIndex';
import { getLocalCoverAssetUrl } from './localCoverAssetUrl';

// Folia 0.8.6 album fallback, adapted to the web catalog. Resolve merged album identities,
// never folder names or text tags. Borrow artwork for display only, without patching records.
type Catalog = { entities: LocalLibraryEntity[]; assignments: LocalLibraryAssignment[] };
type CoverIndex = Catalog & { byAlbum: Map<string, LocalSong> };
const cache = new WeakMap<readonly LocalSong[], CoverIndex>();

function visibleCover(song: LocalSong, size: number) {
    return (song.useOnlineCover && song.onlineMetadata?.coverUrl) || getLocalCoverAssetUrl(song.localCoverAssetId, size);
}

export function lookupAlbumArtwork(songs: readonly LocalSong[], catalog: Catalog, albumId: string, size: number) {
    let index = cache.get(songs);
    if (index?.entities !== catalog.entities || index.assignments !== catalog.assignments) {
        const byAlbum = new Map<string, LocalSong>();
        const byId = new Map(songs.map(song => [song.id, song]));
        const entities = new Map(catalog.entities.map(entity => [entity.id, entity]));
        for (const assignment of catalog.assignments) {
            if (!assignment.albumEntityId) continue;
            const song = byId.get(assignment.songId);
            const album = followEntityRedirect(assignment.albumEntityId, entities);
            if (!song || !album || entities.get(album)?.kind !== 'album') continue;
            const preferred = byAlbum.get(album);
            if (preferred && preferred.addedAt >= song.addedAt) continue;
            if (visibleCover(song, size)) byAlbum.set(album, song);
        }
        index = { entities: catalog.entities, assignments: catalog.assignments, byAlbum };
        cache.set(songs, index);
    }
    const source = index.byAlbum.get(albumId);
    return source ? visibleCover(source, size) : null;
}
