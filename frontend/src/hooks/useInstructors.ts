import useSWR from 'swr';
import { Instructor, ServerResponseMany } from '@/types';

/**
 * Returns the instructors an admin may assign at a facility: its active
 * admins, as Programs lists them for classes. Programs puts an "Unassigned"
 * entry first, which a reschedule doesn't offer.
 */
export function useInstructors(
    facilityId: string | number | undefined,
    enabled = true
): Instructor[] {
    const { data } = useSWR<ServerResponseMany<Instructor>>(
        enabled && facilityId
            ? `/api/program-facilities/${facilityId}/instructors`
            : null
    );
    return (data?.data ?? []).filter((i) => i.id !== 0);
}
