import useSWR from 'swr';
import API from '@/api/api';
import type { ServerResponseOne } from '@/types';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/provider-platforms/requestTimeout';
import { requestMessage } from '@/features/provider-platforms/providers/requestMessage';

export interface PlatformCourse {
    id: string;
    name: string;
}

const providerRoot = (providerId: number) =>
    `platform-provider/providers/${providerId}`;

// A platform's courses. With a facility, the list is what that facility can
// approve (for Essential Education, its school's products). It's a POST,
// since it reads the platform, so it's read again only when asked.
export function usePlatformCourses(
    providerId: number,
    facilityId: number,
    wanted = true
) {
    const path = facilityId
        ? `${providerRoot(providerId)}/courses?facility_id=${facilityId}`
        : `${providerRoot(providerId)}/courses`;
    return useSWR<PlatformCourse[], Error>(
        wanted && providerId ? ['platform-courses', path] : null,
        async () => {
            const r = await API.post<{ courses: PlatformCourse[] }, object>(
                path,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (!r.success || r.type !== 'one')
                throw new Error(
                    requestMessage(r, "Unable to read the platform's courses.")
                );
            return r.data.courses;
        },
        { revalidateIfStale: false, revalidateOnReconnect: false }
    );
}

// A facility's course approvals on a platform, and its residents' access.
export function useCourseAccess<T>(providerId: number, facilityId: number) {
    return useSWR<ServerResponseOne<T>>(
        providerId && facilityId
            ? `/api/${providerRoot(providerId)}/access?facility_id=${facilityId}`
            : null
    );
}
