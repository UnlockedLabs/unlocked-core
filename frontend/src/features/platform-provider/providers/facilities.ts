import useSWR from 'swr';
import type { ServerResponseMany } from '@/types';
import { facilitiesKey } from './keys';

export interface FacilityChoice {
    id: number;
    name: string;
}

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
