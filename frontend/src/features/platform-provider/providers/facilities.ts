import useSWR from 'swr';
import type { ServerResponseMany } from '@/types';
import { facilitiesKey } from './keys';

export interface FacilityChoice {
    id: number;
    name: string;
}

// The institutions for the Learning Platforms facility pickers, when
// wanted, all on one page as Facility Management asks for them.
export function useFacilities(wanted = true) {
    const { data, error, isLoading, mutate } = useSWR<
        ServerResponseMany<FacilityChoice>,
        Error
    >(facilitiesKey(wanted));
    return {
        facilities: data?.data ?? [],
        error,
        isLoading,
        reload: () => void mutate()
    };
}
