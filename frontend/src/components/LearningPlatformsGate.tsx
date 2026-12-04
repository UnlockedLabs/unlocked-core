import type { ComponentType, ReactNode } from 'react';
import useSWR from 'swr';
import PlatformProviderStatus from '@/pages/PlatformProviderStatus';
import { ServerResponseOne } from '@/types';

// Falls back to the status page (e.g. on a fresh deployment) so a page never
// runs against a Platform Provider service that isn't there.
export default function LearningPlatformsGate({
    title,
    children
}: {
    title: string;
    children: ReactNode;
}) {
    const { data, error, isLoading } = useSWR<
        ServerResponseOne<{ status?: string }>,
        Error
    >('/api/platform-provider/status');
    if (isLoading || error || data?.data?.status !== 'connected') {
        return <PlatformProviderStatus title={title} />;
    }
    return <>{children}</>;
}

export function withLearningPlatformsGate(
    title: string,
    Page: ComponentType
): ComponentType {
    function Gated() {
        return (
            <LearningPlatformsGate title={title}>
                <Page />
            </LearningPlatformsGate>
        );
    }
    return Gated;
}
