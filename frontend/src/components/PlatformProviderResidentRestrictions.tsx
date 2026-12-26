import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import {
    applyResidentPolicy,
    ResidentPolicy,
    useResidentPolicy
} from '@/features/platform-provider/residentPolicy';
export default function PlatformProviderResidentRestrictions({
    allocationId
}: {
    allocationId: number;
}) {
    const { policy, applied, error, isLoading, reload, show } =
        useResidentPolicy(allocationId);
    // Changes not yet applied, shown over the policy the service has.
    const [edited, setEdited] = useState<ResidentPolicy>();
    const [busy, setBusy] = useState(false);
    // Stays empty until the policy is read, so defaults are never applied
    // over a policy that couldn't be read.
    const form = edited ?? policy;
    const edit = (patch: Partial<ResidentPolicy>) => {
        if (form) setEdited({ ...form, ...patch });
    };
    async function apply() {
        if (!form) return;
        setBusy(true);
        try {
            const saved = await applyResidentPolicy(
                form,
                'Applied.',
                'Changes saved. Access update needs attention.'
            );
            if (saved) {
                setEdited(undefined);
                show(saved);
            }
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
            {form && (
                <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1">
                        Discussions
                        <Select
                            value={form.discussions}
                            onValueChange={(v) => edit({ discussions: v })}
                            disabled={busy}
                        >
                            <SelectTrigger aria-label="Discussions">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="off">Off</SelectItem>
                                <SelectItem value="read_only">
                                    Read only
                                </SelectItem>
                                <SelectItem value="participate">
                                    Read and post
                                </SelectItem>
                            </SelectContent>
                        </Select>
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
                                onChange={(e) =>
                                    edit({ [key]: e.target.checked })
                                }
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
            )}
            <p className="text-sm">
                Discussions, private messaging and conference chat are separate
                communication channels.
            </p>
            <Button
                disabled={busy || !form}
                variant="brand"
                onClick={() => void apply()}
            >
                {busy ? 'Applying…' : 'Apply resident restrictions'}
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
                      : edited
                        ? 'Changes not yet applied.'
                        : applied
                          ? applied.status === 'verified'
                              ? 'Applied.'
                              : 'Access update needs attention.'
                          : 'No feature policy has been applied.'}
                {applied && applied.status !== 'verified' && (
                    <p>
                        Some restrictions cannot yet be applied. New enrollments
                        and course launches are paused. An already-open platform
                        session may still have access.
                    </p>
                )}
            </div>
            <details className="text-sm">
                <summary className="cursor-pointer">Technical details</summary>
                <p>
                    Policy revision {applied?.revision ?? '—'} ·{' '}
                    {applied?.status ?? 'Not applied'}
                </p>
                <p>{applied?.message}</p>
            </details>
            {applied?.verified_at && (
                <p className="text-xs">
                    Last verified:{' '}
                    {new Date(applied.verified_at).toLocaleString()}
                </p>
            )}
        </section>
    );
}
