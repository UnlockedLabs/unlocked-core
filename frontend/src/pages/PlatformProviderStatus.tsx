import useSWR from 'swr';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ServerResponseOne } from '@/types';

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

export default function PlatformProviderStatus({ title }: { title: string }) {
    const { data, error, isLoading } = useSWR<
        ServerResponseOne<PlatformProviderServiceStatus>,
        Error
    >('/api/platform-provider/status');
    const status = data?.data;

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
                        <p>
                            The Platform Provider service could not be reached.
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
