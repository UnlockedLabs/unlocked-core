import { useEffect, useState } from 'react';
import { mutate } from 'swr';
import API from '@/api/api';
import { Button } from '@/components/ui/button';
import LMSConnectionTest from '@/components/LMSConnectionTest';
import { refreshPlatformCheck } from './platformCheck';
import SetupCard from './SetupCard';
import {
    canvasSignInKey,
    loginsLeftWarning,
    registerCanvasSignIn
} from './canvasSignIn';
import type { PlatformSetupProps } from './types';
import { requestMessage } from './requestMessage';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';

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
    const [origin, setOrigin] = useState('');
    const [savedOrigin, setSavedOrigin] = useState('');
    const [loading, setLoading] = useState(true);
    const unsaved = !!savedOrigin && normalize(origin) !== savedOrigin;
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');

    // The saved address must load before it can be edited, so a failed read
    // can't let an empty field overwrite it.
    const [loadFailed, setLoadFailed] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);
    useEffect(() => {
        let current = true;
        setLoading(true);
        setLoadFailed(false);
        void API.get<LaunchConfig>('platform-provider/launch-configs').then(
            (r) => {
                if (!current) return;
                if (r.success && r.type === 'many') {
                    const value =
                        (r.data ?? []).find(
                            (c) => c.provider_id === provider.id
                        )?.public_origin ?? '';
                    setOrigin(value);
                    setSavedOrigin(value);
                    setMessage('');
                } else {
                    setLoadFailed(true);
                    setMessage('Unable to load the saved browser address.');
                }
                setLoading(false);
            }
        );
        return () => {
            current = false;
        };
    }, [provider.id, loadAttempt]);

    async function save() {
        setBusy(true);
        setMessage('Saving browser address…');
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
                setMessage(
                    requestMessage(r, 'Unable to save browser address.')
                );
                return;
            }
            setSavedOrigin(body.public_origin);
            setOrigin(body.public_origin);
            // The sign-in settings shown above follow the address, and the
            // connection test runs again.
            void mutate(canvasSignInKey(provider.id));
            refreshPlatformCheck(provider.id);
            const warning = r.type === 'one' ? r.data.warning : undefined;
            if (warning) {
                setMessage(warning);
                return;
            }
            if (signInRegistered) {
                setMessage(
                    (
                        'Browser address saved. The connection test below runs again in a few seconds. ' +
                        loginsLeftWarning(r.data)
                    ).trim()
                );
                return;
            }
            setMessage('Browser address saved. Setting up resident sign-in…');
            const registration = await registerCanvasSignIn(provider.id);
            onChanged();
            void mutate(canvasSignInKey(provider.id));
            refreshPlatformCheck(provider.id);
            setMessage(
                registration.success
                    ? (
                          'Browser address saved and resident sign-in set up. The connection test below runs again in a few seconds. ' +
                          loginsLeftWarning(registration.data)
                      ).trim()
                    : 'Browser address saved, but resident sign-in could not be set up. ' +
                          requestMessage(
                              registration,
                              'Check the platform connection, then retry.'
                          )
            );
        } catch {
            setMessage(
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
                            onChange={(e) => setOrigin(e.target.value)}
                        />
                    </label>
                    {loadFailed && (
                        <Button
                            variant="outline"
                            onClick={() => setLoadAttempt((n) => n + 1)}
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
                    {message}
                </p>
            </SetupCard>

            <LMSConnectionTest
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
