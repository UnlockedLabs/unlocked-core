import { useState } from 'react';
import useSWR, { mutate } from 'swr';
import { toast } from 'sonner';
import API from '@/api/api';
import type { ServerResponseMany } from '@/types';
import { Button } from '@/components/ui/button';
import PlatformProviderConnectionTest from '@/components/PlatformProviderConnectionTest';
import { refreshPlatformCheck } from './platformCheck';
import SetupCard from './SetupCard';
import {
    canvasSignInKey,
    loginsLeftWarning,
    registerCanvasSignIn
} from './canvasSignIn';
import type { PlatformSetupProps } from './types';
import { requestMessage } from './requestMessage';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/platform-provider/requestTimeout';

interface LaunchConfig {
    provider_id: number;
    public_origin: string;
    // Residents' logins left to move when saving set up sign-in again.
    logins?: { moved: number; left: number };
    // Why sign-in couldn't be set up again; the address is saved anyway.
    warning?: string;
}

const normalize = (origin: string) => origin.trim().replace(/\/$/, '');

export default function BrowserAddressSetup({
    provider,
    profile,
    diagnosticsTarget,
    onChanged,
    signInRegistered
}: PlatformSetupProps & {
    signInRegistered: boolean;
}) {
    const configs = useSWR<ServerResponseMany<LaunchConfig>>(
        '/api/platform-provider/launch-configs'
    );
    const loading = configs.isLoading;
    // The saved address must load before it can be edited, so a failed read
    // can't let an empty field overwrite it.
    const loadFailed = !configs.data && !!configs.error;
    const savedOrigin =
        configs.data?.data.find((c) => c.provider_id === provider.id)
            ?.public_origin ?? '';
    // What the admin typed, shown over the saved address.
    const [typed, setTyped] = useState<string>();
    const origin = typed ?? savedOrigin;
    const unsaved = !!savedOrigin && normalize(origin) !== savedOrigin;
    const [busy, setBusy] = useState(false);

    async function save() {
        setBusy(true);
        try {
            const body = {
                provider_id: provider.id,
                public_origin: normalize(origin)
            };
            // Saving can set up resident sign-in again, which takes longer
            // than most requests.
            const r = await API.put<LaunchConfig, typeof body>(
                'platform-provider/launch-configs',
                body,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            // Once sign-in is set up, saving sets it up again with the new
            // address. The address is saved even when Canvas couldn't take
            // it; the warning says so.
            if (!r.success) {
                toast.error(
                    requestMessage(r, 'Unable to save browser address.')
                );
                return;
            }
            await configs.mutate();
            setTyped(undefined);
            // The sign-in settings shown above follow the address, and the
            // connection test runs again.
            void mutate(canvasSignInKey(provider.id));
            refreshPlatformCheck(provider.id);
            const warning = r.type === 'one' ? r.data.warning : undefined;
            if (warning) {
                toast.warning(warning);
                return;
            }
            if (signInRegistered) {
                toast.success(
                    'Browser address saved. The connection test below runs again in a few seconds.'
                );
                const left = loginsLeftWarning(r.data);
                if (left) toast.warning(left);
                return;
            }
            const registration = await registerCanvasSignIn(provider.id);
            onChanged();
            void mutate(canvasSignInKey(provider.id));
            refreshPlatformCheck(provider.id);
            if (registration.success) {
                toast.success(
                    'Browser address saved and resident sign-in set up. The connection test below runs again in a few seconds.'
                );
                const left = loginsLeftWarning(registration.data);
                if (left) toast.warning(left);
            } else
                toast.warning(
                    'Browser address saved, but resident sign-in could not be set up. ' +
                        requestMessage(
                            registration,
                            'Check the platform connection, then retry.'
                        )
                );
        } catch {
            toast.error(
                'Setup could not finish. Reload to check what was saved before retrying.'
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <SetupCard
                title="Resident browser address"
                description={profile.browserAddressHelp}
            >
                <>
                    <label className="grid gap-1 max-w-xl text-sm">
                        Address
                        <input
                            className="w-full min-w-0 rounded-md border bg-background p-2"
                            type="url"
                            placeholder="https://learning.example.org"
                            value={origin}
                            disabled={busy || loading || loadFailed}
                            onChange={(e) => setTyped(e.target.value)}
                        />
                    </label>
                    {loadFailed && (
                        <Button
                            variant="outline"
                            onClick={() => void configs.mutate()}
                        >
                            Retry loading the address
                        </Button>
                    )}
                    <Button
                        disabled={
                            busy || loading || loadFailed || !origin.trim()
                        }
                        variant="brand"
                        onClick={() => void save()}
                    >
                        {signInRegistered
                            ? 'Save browser address'
                            : 'Save address and set up resident sign-in'}
                    </Button>
                </>
                <p role="status" className="text-sm">
                    {loadFailed
                        ? 'Unable to load the saved browser address.'
                        : busy
                          ? 'Saving browser address…'
                          : ''}
                </p>
            </SetupCard>

            <PlatformProviderConnectionTest
                diagnosticsTarget={diagnosticsTarget}
                providerId={provider.id}
                profile={profile}
                blocked={
                    loading
                        ? 'Loading the saved settings…'
                        : !savedOrigin
                          ? 'Save the resident browser address above before testing.'
                          : unsaved
                            ? 'Save the address you changed above before testing.'
                            : !signInRegistered
                              ? 'Set up resident sign-in above before testing.'
                              : ''
                }
                unsaved={unsaved}
            />
        </>
    );
}
