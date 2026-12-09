import { useEffect, useState } from 'react';
import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import LMSConnectionTest from '@/components/LMSConnectionTest';
import SetupCard from './SetupCard';
import type { PlatformSetupProps } from './types';

interface LaunchConfig {
    provider_id: number;
    public_origin: string;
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
            const r = await API.put<LaunchConfig, typeof body>(
                'platform-provider/launch-configs',
                body
            );
            // Saving also registers resident sign-in the first time. The
            // address can be saved even when the sign-in server couldn't
            // take it; the message says so, and it counts as saved.
            if (!r.success && !r.message?.startsWith('Browser address saved')) {
                setMessage(r.message || 'Unable to save browser address.');
                return;
            }
            setSavedOrigin(body.public_origin);
            setOrigin(body.public_origin);
            if (!r.success) {
                setMessage(r.message);
                return;
            }
            if (signInRegistered) {
                setMessage(
                    'Browser address saved. Run the connection test next.'
                );
                return;
            }
            setMessage('Browser address saved. Registering resident sign-in…');
            const registration = await API.post<unknown, object>(
                'platform-provider/oidc/clients',
                { provider_platform_id: provider.id, auto_register: true },
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            onChanged();
            setMessage(
                registration.success
                    ? 'Browser address and resident sign-in registration saved. Run the connection test next.'
                    : 'Browser address saved, but resident sign-in registration failed. ' +
                          (registration.message ||
                              'Check the platform connection, then retry.')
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
                            : 'Save address and register resident sign-in'}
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
                ready={
                    !loading &&
                    !!savedOrigin &&
                    normalize(origin) === savedOrigin &&
                    signInRegistered
                }
                resetKey={origin}
            />
        </>
    );
}
