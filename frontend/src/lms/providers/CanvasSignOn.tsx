import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { ArrowPathIcon, KeyIcon } from '@heroicons/react/24/outline';
import type { OidcClient, ProviderPlatform, ServerResponseOne } from '@/types';
import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import SetupCard from './SetupCard';

export default function CanvasSignOn({
    provider,
    registered,
    onChanged
}: {
    provider: ProviderPlatform;
    registered: boolean;
    onChanged: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const [showRecreate, setShowRecreate] = useState(false);
    const [detailsKey, setDetailsKey] = useState(0);

    const register = async () => {
        setBusy(true);
        const resp = await API.post<OidcClient, object>(
            'platform-provider/oidc/clients',
            { provider_platform_id: provider.id, auto_register: true },
            undefined,
            CANVAS_REQUEST_TIMEOUT_MS
        );
        setBusy(false);
        if (resp.success) {
            toast.success('Resident sign-in registered.');
            onChanged();
        } else
            toast.error(resp.message || 'Unable to register resident sign-in.');
    };

    const recreate = async () => {
        setShowRecreate(false);
        setBusy(true);
        const resp = await API.post<OidcClient, object>(
            `platform-provider/oidc/clients/${provider.oidc_id}/recreate`,
            {},
            undefined,
            CANVAS_REQUEST_TIMEOUT_MS
        );
        setBusy(false);
        if (resp.success) {
            toast.success('Sign-in client recreated.');
            setDetailsKey((k) => k + 1);
            onChanged();
        } else
            toast.error(
                resp.message || 'Unable to recreate the sign-in client.'
            );
    };

    return (
        <SetupCard
            title="Resident sign-in (OpenID Connect)"
            description="Residents sign in to Canvas through UnlockEd. Canvas's OpenID Connect authentication settings use the sign-in client below."
        >
            <p className="text-sm">
                Status:{' '}
                <strong>{registered ? 'Registered' : 'Not registered'}</strong>
            </p>
            {provider.oidc_id > 0 && (
                <SignInClientDetails
                    key={`${provider.oidc_id}/${detailsKey}`}
                    oidcId={provider.oidc_id}
                />
            )}
            {provider.oidc_id > 0 ? (
                <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setShowRecreate(true)}
                >
                    <ArrowPathIcon className="size-4 mr-2" />
                    {busy ? 'Working…' : 'Recreate sign-in client'}
                </Button>
            ) : (
                <>
                    <p className="text-sm text-muted-foreground">
                        Saving the resident browser address below registers it.
                        You can also register it now.
                    </p>
                    <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => void register()}
                    >
                        <KeyIcon className="size-4 mr-2" />
                        {busy ? 'Registering…' : 'Register resident sign-in'}
                    </Button>
                </>
            )}
            <ConfirmDialog
                open={showRecreate}
                onOpenChange={setShowRecreate}
                title="Recreate sign-in client"
                description={`This deletes ${provider.name}'s current sign-in client, creates a new one and registers it in Canvas. Use this only if resident sign-in has stopped working. Continue?`}
                confirmLabel="Recreate"
                onConfirm={() => void recreate()}
                variant="destructive"
            />
        </SetupCard>
    );
}

function SignInClientDetails({ oidcId }: { oidcId: number }) {
    const { data, error, isLoading } = useSWR<
        ServerResponseOne<OidcClient>,
        Error
    >(`/api/platform-provider/oidc/clients/${oidcId}`);
    const client = data?.data;

    if (isLoading) return <Skeleton className="h-10 w-full rounded-md" />;
    if (error || !client)
        return (
            <p className="text-sm text-destructive">
                Unable to load the sign-in client&apos;s details. Reload the
                page, or recreate the sign-in client if it was deleted.
            </p>
        );

    const fields = [
        { label: 'Client ID', value: client.client_id },
        { label: 'Client secret', value: client.client_secret },
        { label: 'Authorization endpoint', value: client.auth_url },
        { label: 'Token endpoint', value: client.token_url },
        { label: 'Scopes', value: client.scope }
    ];
    return (
        <details className="text-sm">
            <summary className="cursor-pointer">Sign-in client details</summary>
            <div className="mt-3 space-y-3">
                {fields.map((f) => (
                    <div
                        key={f.label}
                        className="flex flex-col gap-1 rounded-md bg-[#E2E7EA] p-3"
                    >
                        <span className="text-xs font-medium text-muted-foreground">
                            {f.label}
                        </span>
                        <span className="font-mono text-foreground break-all">
                            {f.value}
                        </span>
                    </div>
                ))}
            </div>
        </details>
    );
}
