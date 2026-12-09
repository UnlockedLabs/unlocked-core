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
    role_id?: string;
    status?: string;
    message?: string;
    verified_at?: string;
}
const defaults = (id: number): Policy => ({
    allocation_id: id,
    discussions: 'read_only',
    messaging: false,
    roster: false,
    collaborations: false,
    conferences: false
});
export default function LMSResidentRestrictions({
    allocationId
}: {
    allocationId: number;
}) {
    const [form, setForm] = useState<Policy>(defaults(allocationId));
    const [saved, setSaved] = useState<Policy>();
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    // loaded stays false after a failed read, so the defaults shown are never
    // applied over a policy that couldn't be read.
    const [loaded, setLoaded] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [message, setMessage] = useState('');
    useEffect(() => {
        let current = true;
        setLoading(true);
        setLoaded(false);
        setMessage('');
        setSaved(undefined);
        setForm(defaults(allocationId));
        void API.get<Policy>(
            `platform-provider/allocations/${allocationId}/resident-policy`
        ).then((r) => {
            if (!current) return;
            if (r.success && r.type === 'one') {
                setForm(r.data);
                if (r.data.revision) setSaved(r.data);
                setLoaded(true);
            } else setMessage('Unable to load resident restrictions.');
            setLoading(false);
        });
        return () => {
            current = false;
        };
    }, [allocationId, attempt]);
    const edit = (patch: Partial<Policy>) => {
        setForm({ ...form, ...patch });
        setMessage('Changes not yet applied.');
    };
    async function apply() {
        setBusy(true);
        setMessage('Saving and checking restrictions…');
        try {
            const r = await API.put<Policy, Policy>(
                `platform-provider/allocations/${allocationId}/resident-policy`,
                form,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (r.success && r.type === 'one') {
                setForm(r.data);
                setSaved(r.data);
                setMessage(
                    r.data.status === 'verified'
                        ? 'Applied.'
                        : 'Changes saved. Access update needs attention.'
                );
            } else
                setMessage(
                    r.message || 'Unable to apply resident restrictions.'
                );
        } finally {
            setBusy(false);
        }
    }
    return (
        <section className="rounded-md border p-4 space-y-3">
            <h3 className="font-semibold">Resident restrictions</h3>
            <p className="text-sm text-muted-foreground">
                What residents at this facility can use in Canvas. These
                settings are separate from purchased seats and license rules.
            </p>
            <fieldset
                disabled={busy || loading || !loaded}
                className="grid gap-3 sm:grid-cols-2"
            >
                <label className="grid gap-1">
                    Discussions
                    <select
                        className="rounded-md border p-2 bg-background"
                        value={form.discussions}
                        onChange={(e) => edit({ discussions: e.target.value })}
                    >
                        <option value="off">Off</option>
                        <option value="read_only">Read only</option>
                        <option value="participate">Read and post</option>
                    </select>
                </label>
                {(
                    [
                        ['messaging', 'Private messaging'],
                        ['roster', 'View course participants'],
                        ['collaborations', 'Collaborations'],
                        ['conferences', 'Conferences']
                    ] as const
                ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={form[key]}
                            onChange={(e) => edit({ [key]: e.target.checked })}
                        />
                        {label}:{' '}
                        {form[key]
                            ? 'On'
                            : key === 'roster'
                              ? 'Hidden and restricted'
                              : 'Off'}
                    </label>
                ))}
            </fieldset>
            <p className="text-sm">
                Discussions, private messaging and conference chat are separate
                communication channels.
            </p>
            <Button
                disabled={busy || loading || !loaded}
                variant="brand"
                onClick={() => void apply()}
            >
                {busy ? 'Applying…' : 'Apply resident restrictions'}
            </Button>
            {!loading && !loaded && (
                <Button
                    variant="outline"
                    onClick={() => setAttempt(attempt + 1)}
                >
                    Try loading again
                </Button>
            )}
            <div role="status">
                {message ||
                    (saved
                        ? saved.status === 'verified'
                            ? 'Applied.'
                            : 'Access update needs attention.'
                        : 'No feature policy has been applied.')}
                {saved && saved.status !== 'verified' && (
                    <p>
                        Some restrictions cannot yet be applied. New enrollments
                        and course launches are paused. An already-open LMS
                        session may still have access.
                    </p>
                )}
            </div>
            <details className="text-sm">
                <summary className="cursor-pointer">Technical details</summary>
                <p>
                    Policy revision {saved?.revision ?? '—'} ·{' '}
                    {saved?.status ?? 'Not applied'}
                </p>
                <p>{saved?.message}</p>
            </details>
            {saved?.verified_at && (
                <p className="text-xs">
                    Last verified:{' '}
                    {new Date(saved.verified_at).toLocaleString()}
                </p>
            )}
        </section>
    );
}
