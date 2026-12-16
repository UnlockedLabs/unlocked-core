import useSWR from 'swr';
import type { ServerResponseMany } from '@/types';

export interface FacilityChoice {
    id: number;
    name: string;
}

// The facilities for the Learning Platforms facility pickers, when wanted.
// Core answers every facility on one page.
export function useFacilities(wanted = true) {
    const { data, error, isLoading, mutate } = useSWR<
        ServerResponseMany<FacilityChoice>,
        Error
    >(wanted ? '/api/facilities' : null);
    return {
        facilities: data?.data ?? [],
        error,
        isLoading,
        reload: () => void mutate()
    };
}
