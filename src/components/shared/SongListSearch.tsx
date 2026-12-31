import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { normalizeSearchText, splitWords } from '../command-palette/search/normalize';

// A list filter only changes which rows are visible. Queue actions always receive the source index.
export function matchingRows(texts: string[], query: string): number[] {
    const words = splitWords(normalizeSearchText(query));
    const rows: number[] = [];
    texts.forEach((text, index) => {
        if (words.every(word => text.includes(word))) rows.push(index);
    });
    return rows;
}

export function useListFilter<T>(items: T[], getSearchText?: (item: T) => string) {
    const [query, setQuery] = useState('');
    // Never index a large collection just because its panel mounted. Reuse the text between keystrokes.
    const filtering = !!query.trim();
    const texts = useMemo(() => filtering && getSearchText ? items.map(item => getSearchText(item)) : null,
        [filtering, items, getSearchText]);
    const rows = useMemo(() => texts ? matchingRows(texts, query) : null, [texts, query]);
    return { query, setQuery, rows, count: rows?.length ?? items.length };
}

interface SongListSearchProps {
    query: string;
    setQuery: (value: string) => void;
    count: number;
    total: number;
}

export function SongListSearch({ query, setQuery, count, total }: SongListSearchProps) {
    const { t } = useTranslation();
    const input = React.useRef<HTMLInputElement>(null);
    return (
        <div className="mb-2 flex h-11 shrink-0 items-center gap-2 rounded-xl bg-current/5 pl-3 focus-within:ring-1 focus-within:ring-current/40">
            <Search aria-hidden size={16} className="shrink-0 opacity-60" />
            <input
                ref={input}
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === 'Escape' && query) {
                        event.preventDefault();
                        event.stopPropagation();
                        setQuery('');
                    }
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                aria-label={t('queue.searchList')}
                placeholder={t('queue.searchHint')}
                className="h-full min-w-0 flex-1 select-text appearance-none bg-transparent text-base text-inherit outline-none placeholder:text-sm placeholder:text-current/60 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
                <>
                    <span role="status" className="shrink-0 text-xs tabular-nums opacity-70">{count}/{total}</span>
                    <button
                        type="button"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl hover:bg-current/10"
                        aria-label={t('options.settingsSearchClear')}
                        onClick={() => { setQuery(''); input.current?.focus(); }}
                    >
                        <X aria-hidden size={17} />
                    </button>
                </>
            )}
        </div>
    );
}
