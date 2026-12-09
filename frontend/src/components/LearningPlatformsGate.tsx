import type { ReactNode } from 'react';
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
    // SWR keeps the last answer when a later check fails, so a page already
    // open, such as a form being filled in, stays open; only a page that
    // never saw the service connected shows the status page.
    const { data } = useSWR<ServerResponseOne<{ status?: string }>, Error>(
        '/api/platform-provider/status'
    );
    if (data?.data?.status !== 'connected') {
        return <PlatformProviderStatus title={title} />;
    }
    return <>{children}</>;
}
