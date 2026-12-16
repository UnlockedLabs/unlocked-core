import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { ArrowPathIcon, KeyIcon } from '@heroicons/react/24/outline';
import type { ProviderPlatform, ServerResponseOne } from '@/types';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import SetupCard from './SetupCard';
import { requestMessage } from './requestMessage';
import {
    canvasSignInKey,
    loginsLeftWarning,
    registerCanvasSignIn,
    type CanvasSAMLSettings
} from './canvasSignIn';
import { refreshPlatformCheck } from '@/features/provider-platforms/providers/platformCheck';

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
    const { data, error, isLoading, mutate } = useSWR<
        ServerResponseOne<CanvasSAMLSettings>,
        Error
    >(canvasSignInKey(provider.id));
    const settings = data?.data;

    const register = async () => {
        setBusy(true);
        const resp = await registerCanvasSignIn(provider.id);
        setBusy(false);
        if (resp.success) {
            toast.success('Resident sign-in set up in Canvas.');
            const warning = loginsLeftWarning(resp.data);
            if (warning) toast.warning(warning);
            void mutate();
            refreshPlatformCheck(provider.id);
            onChanged();
        } else
            toast.error(
                requestMessage(resp, 'Unable to set up resident sign-in.')
            );
    };

    const fields = settings?.configured
        ? [
              { label: 'Canvas entity ID', value: settings.entity_id },
              { label: 'Sign-ins are sent to', value: settings.acs_url },
              {
                  label: 'Sign-ins Canvas starts',
                  value:
                      (settings.signing_certificates ?? 0) > 0
                          ? 'Accepted: Canvas signs them and UnlockEd checks the signature'
                          : 'Not accepted: Canvas has no signing key, so residents start from UnlockEd'
              }
          ]
        : [];

    return (
        <SetupCard
            title="Resident sign-in (SAML)"
            description="Residents sign in to Canvas through UnlockEd. Setting this up adds UnlockEd as a SAML sign-in provider in Canvas and saves Canvas's sign-in settings here. It needs the resident browser address below."
        >
            <p className="text-sm">
                Status: <strong>{registered ? 'Set up' : 'Not set up'}</strong>
            </p>
            {isLoading && <Skeleton className="h-10 w-full rounded-md" />}
            {error && (
                <p className="text-sm text-destructive">
                    Unable to load Canvas&apos;s sign-in settings. Reload the
                    page.
                </p>
            )}
            {fields.length > 0 && (
                <details className="text-sm">
                    <summary className="cursor-pointer">
                        Canvas sign-in settings
                    </summary>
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
            )}
            <Button
                variant="outline"
                disabled={busy}
                onClick={() => void register()}
            >
                {registered ? (
                    <ArrowPathIcon className="size-4 mr-2" />
                ) : (
                    <KeyIcon className="size-4 mr-2" />
                )}
                {busy
                    ? 'Working…'
                    : registered
                      ? 'Set up resident sign-in again'
                      : 'Set up resident sign-in'}
            </Button>
            {!registered && (
                <p className="text-sm text-muted-foreground">
                    Saving the resident browser address below also sets it up.
                </p>
            )}
        </SetupCard>
    );
}
