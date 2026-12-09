import { useEffect } from 'react';
import useSWR, { mutate as refreshKey } from 'swr';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ServerResponseOne } from '@/types';
import { Button } from '@/components/ui/button';

interface PlatformProvider {
    id: string;
    name: string;
    status: string;
    operations: string[];
}

interface PlatformProviderServiceStatus {
    status: string;
    service: string;
    schema_version: number;
    providers: PlatformProvider[];
}

// readStatus tells "not set up here" from "not reachable": core answers 404
// when PLATFORM_PROVIDER_URL isn't set, so the route doesn't exist.
async function readStatus(
    url: string
): Promise<ServerResponseOne<PlatformProviderServiceStatus> | null> {
    const res = await fetch(url, {
        credentials: 'include',
        headers: {
            'X-Requested-With': 'XMLHttpRequest',
            Accept: 'application/json'
        }
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.statusText || `HTTP ${res.status}`);
    return (await res.json()) as ServerResponseOne<PlatformProviderServiceStatus>;
}

export default function PlatformProviderStatus({ title }: { title: string }) {
    // Its own key: this read answers null for "not set up", unlike the
    // gate's read of the same address.
    const { data, error, isLoading, isValidating, mutate } = useSWR<
        ServerResponseOne<PlatformProviderServiceStatus> | null,
        Error
    >(['platform-provider-status-page'], () =>
        readStatus('/api/platform-provider/status')
    );
    const status = data?.data;
    // Shown by the gate when its own check failed: once this one finds the
    // service connected, the gate checks again and shows the page.
    useEffect(() => {
        if (status?.status === 'connected')
            void refreshKey('/api/platform-provider/status');
    }, [status?.status]);

    return (
        <div className="space-y-6 p-6">
            <PageHeader title={title} />
            <Card>
                <CardHeader>
                    <CardTitle>Platform Provider service</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    {isLoading && (
                        <p>Checking the Platform Provider service…</p>
                    )}
                    {error && (
                        <p className="flex flex-wrap items-center gap-2">
                            The Platform Provider service could not be reached.
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={isValidating}
                                onClick={() => {
                                    void mutate();
                                    // The gate reads the same address; once
                                    // it's connected the page appears.
                                    void refreshKey(
                                        '/api/platform-provider/status'
                                    );
                                }}
                            >
                                Retry
                            </Button>
                        </p>
                    )}
                    {!isLoading && !error && !status && (
                        <p>
                            Learning platforms aren&apos;t set up on this
                            UnlockEd yet.
                        </p>
                    )}
                    {status && (
                        <>
                            <p>
                                Platform Provider service:{' '}
                                <strong>{status.status}</strong>
                            </p>
                            {(status.providers ?? []).length === 0 ? (
                                <EmptyState
                                    title="No Platform Provider is available yet."
                                    description="Learning platforms appear here once a Platform Provider is added to the service."
                                />
                            ) : (
                                <ul className="list-disc pl-6">
                                    {status.providers.map((p) => (
                                        <li key={p.id}>
                                            {p.name} ({p.status})
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
