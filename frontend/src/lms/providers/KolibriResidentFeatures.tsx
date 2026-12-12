import { useEffect, useState } from 'react';
import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';

interface Policy {
    allocation_id: number;
    discussions: string;
    messaging: boolean;
    roster: boolean;
    collaborations: boolean;
    conferences: boolean;
    revision?: number;
    status?: string;
    message?: string;
    verified_at?: string;
}

// Kolibri has no discussions, messaging, rosters, collaborations or
// conferences, so the policy is always everything off. Applying it locks
// down Kolibri's learner sign-in settings and checks they stay that way.
const lockedDown = (id: number): Policy => ({
    allocation_id: id,
    discussions: 'off',
    messaging: false,
    roster: false,
    collaborations: false,
    conferences: false
});

export default function KolibriResidentFeatures({
    allocationId
}: {
    allocationId: number;
}) {
    const [saved, setSaved] = useState<Policy>();
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [message, setMessage] = useState('');

    useEffect(() => {
        let current = true;
        setLoading(true);
        setMessage('');
        setSaved(undefined);
        void API.get<Policy>(
            `platform-provider/allocations/${allocationId}/resident-policy`
        ).then((r) => {
            if (!current) return;
            if (r.success && r.type === 'one') {
                if (r.data.revision) setSaved(r.data);
            } else setMessage('Unable to load resident restrictions.');
            setLoading(false);
        });
        return () => {
            current = false;
        };
    }, [allocationId]);

    async function apply() {
        setBusy(true);
        setMessage('Applying and checking restrictions…');
        try {
            const r = await API.put<Policy, Policy>(
                `platform-provider/allocations/${allocationId}/resident-policy`,
                lockedDown(allocationId),
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (r.success && r.type === 'one') {
                setSaved(r.data);
                setMessage(
                    r.data.status === 'verified'
                        ? 'Applied and verified.'
                        : 'Saved, but Kolibri needs attention.'
                );
            } else
                setMessage(
                    r.message || 'Unable to apply resident restrictions.'
                );
        } finally {
            setBusy(false);
        }
    }

    const verified = saved?.status === 'verified';
    return (
        <section className="rounded-md border p-4 space-y-3">
            <h3 className="font-semibold">Resident restrictions</h3>
            <p className="text-sm text-muted-foreground">
                Kolibri has no discussions, private messaging, class participant
                lists, collaborations or conferences. Applying restrictions
                turns off what Kolibri does have: learners signing in without a
                password, signing up, changing their username, name or password,
                deleting their account, guest access, and browsing resources
                their classes don't assign. UnlockEd then reads the settings
                back to check them.
            </p>
            <Button
                disabled={busy || loading}
                variant="brand"
                onClick={() => void apply()}
            >
                {busy
                    ? 'Applying…'
                    : saved
                      ? 'Apply and check again'
                      : 'Apply resident restrictions'}
            </Button>
            <div role="status">
                {message ||
                    (saved
                        ? verified
                            ? 'Applied and verified.'
                            : 'Kolibri needs attention.'
                        : 'Resident restrictions have not been applied.')}
                {saved && !verified && (
                    <p>
                        New enrollments and launches are paused until the
                        restrictions are verified. An already-open Kolibri
                        session may still have access.
                    </p>
                )}
            </div>
            {saved?.message && (
                <details className="text-sm">
                    <summary className="cursor-pointer">
                        Technical details
                    </summary>
                    <p>
                        Policy revision {saved.revision ?? '—'} ·{' '}
                        {saved.status ?? 'Not applied'}
                    </p>
                    <p>{saved.message}</p>
                </details>
            )}
            {saved?.verified_at && (
                <p className="text-xs">
                    Last verified:{' '}
                    {new Date(saved.verified_at).toLocaleString()}
                </p>
            )}
        </section>
    );
}
