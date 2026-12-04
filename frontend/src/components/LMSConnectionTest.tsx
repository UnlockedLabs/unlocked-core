import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import type { LMSProviderProfile } from '@/lms/providers/types';
import { checkStatusLabel } from '@/lms/providers/labels';

interface Check {
    id: string;
    label: string;
    status: string;
    message: string;
}

export default function LMSConnectionTest({
    diagnosticsTarget,
    providerId,
    profile,
    ready,
    resetKey
}: {
    diagnosticsTarget: HTMLElement | null;
    providerId: number;
    profile: LMSProviderProfile;
    ready: boolean;
    // Results are cleared whenever this changes (e.g. an unsaved edit).
    resetKey?: string;
}) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [checks, setChecks] = useState<Check[]>([]);
    useEffect(() => {
        setChecks([]);
        setMessage('');
    }, [resetKey]);
    async function test() {
        setBusy(true);
        setChecks([]);
        setMessage('Checking the saved connection…');
        try {
            const r = await API.post<{ checks: Check[] }, object>(
                'platform-provider/subscriptions/test',
                {
                    provider_id: providerId,
                    product: 'Connection check',
                    quantity: 0,
                    policy: 'unverified',
                    covered_facility_ids: []
                },
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (!r.success || r.type !== 'one') {
                setMessage(r.message || 'Unable to test the saved connection.');
                return;
            }
            const results = (r.data.checks ?? []).filter((c) =>
                profile.visibleChecks.includes(c.id)
            );
            setChecks(results);
            const passed = profile.requiredChecks.every((id) =>
                results.some((c) => c.id === id && c.status === 'pass')
            );
            setMessage(
                passed
                    ? profile.passedMessage
                    : 'Setup needs attention. Review the connection checks below.'
            );
        } catch {
            setMessage(
                'Connection test could not finish. Retry when the service is available.'
            );
        } finally {
            setBusy(false);
        }
    }
    if (!diagnosticsTarget) return null;
    return createPortal(
        <section
            className="rounded-lg border bg-card p-5 space-y-4"
            aria-label="Connection test"
        >
            <h3 className="font-semibold">Connection test</h3>
            <p className="text-sm text-muted-foreground">
                Checks the saved connection and resident sign-in setup. It
                doesn&apos;t sign in a resident or change an enrollment.
            </p>
            <Button
                disabled={busy || !ready}
                variant="brand"
                onClick={() => void test()}
            >
                Test connection and sign-in
            </Button>
            {!ready && (
                <p className="text-sm text-muted-foreground">
                    Save the resident browser address above before testing.
                </p>
            )}
            <p role="status">{message}</p>
            {checks.length > 0 && (
                <details>
                    <summary className="cursor-pointer">
                        View connection results
                    </summary>
                    <ul className="space-y-2 text-sm">
                        {checks.map((c) => (
                            <li key={c.id}>
                                <strong>
                                    {c.label}: {checkStatusLabel(c.status)}
                                </strong>
                                <p>{c.message}</p>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>,
        diagnosticsTarget
    );
}
