import useSWR from 'swr';
import { toast } from 'sonner';
import API from '@/api/api';
import type { ServerResponseOne } from '@/types';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/provider-platforms/requestTimeout';
import { requestMessage } from '@/features/provider-platforms/providers/requestMessage';

// What residents at a facility can use on a platform, and whether the
// platform was checked to match.
export interface ResidentPolicy {
    allocation_id: number;
    discussions: string;
    messaging: boolean;
    roster: boolean;
    collaborations: boolean;
    conferences: boolean;
    revision?: number;
    role_id?: string;
    status?: string;
    message?: string;
    verified_at?: string;
}

const policyPath = (allocationId: number) =>
    `platform-provider/allocations/${allocationId}/resident-policy`;

// The policy the service has for an allocation. Before one is applied the
// service answers its defaults, with no revision.
export function useResidentPolicy(allocationId: number) {
    const { data, error, isLoading, mutate } = useSWR<
        ServerResponseOne<ResidentPolicy>,
        Error
    >(`/api/${policyPath(allocationId)}`);
    const policy = data?.data;
    return {
        policy,
        applied: policy?.revision ? policy : undefined,
        error,
        isLoading,
        reload: () => void mutate(),
        // Shows a policy the service just saved, without reading it again.
        show: (saved: ResidentPolicy) =>
            void mutate((r) => r && { ...r, data: saved }, {
                revalidate: false
            })
    };
}

// Applies a policy and shows the service's answer. Returns the policy saved,
// or nothing when it wasn't.
export async function applyResidentPolicy(
    policy: ResidentPolicy,
    verifiedText: string,
    attentionText: string
) {
    const r = await API.put<ResidentPolicy, ResidentPolicy>(
        policyPath(policy.allocation_id),
        policy,
        CANVAS_REQUEST_TIMEOUT_MS
    );
    if (!r.success || r.type !== 'one') {
        toast.error(
            requestMessage(r, 'Unable to apply resident restrictions.')
        );
        return undefined;
    }
    if (r.data.status === 'verified') toast.success(verifiedText);
    else toast.warning(attentionText);
    return r.data;
}
