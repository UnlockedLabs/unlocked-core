import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    applyResidentPolicy,
    useResidentPolicy
} from '@/features/provider-platforms/residentPolicy';

// Kolibri has no discussions, messaging, rosters, collaborations or
// conferences, so the policy is always everything off. Applying it locks
// down Kolibri's learner sign-in settings and checks they stay that way.
const lockedDown = (id: number) => ({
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
    const {
        applied: saved,
        error,
        isLoading,
        reload,
        show
    } = useResidentPolicy(allocationId);
    const [busy, setBusy] = useState(false);

    async function apply() {
        setBusy(true);
        try {
            const r = await applyResidentPolicy(
                lockedDown(allocationId),
                'Applied and verified.',
                'Saved, but Kolibri needs attention.'
            );
            if (r) show(r);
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
                disabled={busy || isLoading}
                variant="brand"
                onClick={() => void apply()}
            >
                {busy
                    ? 'Applying…'
                    : saved
                      ? 'Apply and check again'
                      : 'Apply resident restrictions'}
            </Button>
            {error && !isLoading && (
                <Button variant="outline" onClick={reload}>
                    Try loading again
                </Button>
            )}
            <div role="status">
                {isLoading
                    ? 'Loading resident restrictions…'
                    : error
                      ? 'Unable to load resident restrictions.'
                      : saved
                        ? verified
                            ? 'Applied and verified.'
                            : 'Kolibri needs attention.'
                        : 'Resident restrictions have not been applied.'}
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
