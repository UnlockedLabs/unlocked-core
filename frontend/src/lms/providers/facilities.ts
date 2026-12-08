import API from '@/api/api';

export interface FacilityChoice {
    id: number;
    name: string;
}

// loadAllFacilities reads every page of facilities, for the Learning
// Platforms facility pickers; undefined when a page can't be read.
export async function loadAllFacilities(): Promise<
    FacilityChoice[] | undefined
> {
    const all: FacilityChoice[] = [];
    for (let page = 1; ; page++) {
        const r = await API.get<FacilityChoice>(
            `facilities?per_page=100&page=${page}`
        );
        if (!r.success || r.type !== 'many') return undefined;
        all.push(...r.data);
        if (!r.meta || page >= r.meta.last_page) return all;
    }
}
