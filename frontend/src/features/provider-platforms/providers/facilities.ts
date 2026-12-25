import useSWR from 'swr';
import type { ServerResponseMany } from '@/types';

export interface FacilityChoice {
    id: number;
    name: string;
}

// The institutions for the Learning Platforms facility pickers, when
// wanted. Core answers 20 a page unless asked for more, so this asks for
// all of them on one page, as Facility Management does.
export function useFacilities(wanted = true) {
    const { data, error, isLoading, mutate } = useSWR<
        ServerResponseMany<FacilityChoice>,
        Error
    >(wanted ? '/api/facilities?per_page=1000' : null);
    return {
        facilities: data?.data ?? [],
        error,
        isLoading,
        reload: () => void mutate()
    };
}
