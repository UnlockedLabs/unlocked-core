import API from '@/api/api';

export interface FacilityChoice {
    id: number;
    name: string;
}

// loadAllFacilities reads every page of facilities, for the Learning
// Platforms facility pickers; undefined when a page can't be read. Core's
// facilities list can answer every page with every facility, so each one is
// kept once, and reading stops at a page with nothing new.
export async function loadAllFacilities(): Promise<
    FacilityChoice[] | undefined
> {
    const all: FacilityChoice[] = [];
    const seen = new Set<number>();
    for (let page = 1; ; page++) {
        const r = await API.get<FacilityChoice>(
            `facilities?per_page=100&page=${page}`
        );
        if (!r.success || r.type !== 'many') return undefined;
        const fresh = r.data.filter((f) => !seen.has(f.id));
        fresh.forEach((f) => seen.add(f.id));
        all.push(...fresh);
        if (!fresh.length || !r.meta || page >= r.meta.last_page) return all;
    }
}
