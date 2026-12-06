import { createPortal } from 'react-dom';
import { useState } from 'react';
import useSWR from 'swr';
import API from '@/api/api';
import type { ServerResponseOne } from '@/types';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import type { LMSProviderProfile } from '@/lms/providers/types';
import { checkStatusLabel } from '@/lms/providers/labels';
import { platformCheckKey } from '@/lms/providers/platformCheck';

interface Check {
    id: string;
    label: string;
    status: string;
    message: string;
}

// The platform's last connection test, which the platform provider runs
// after its settings are saved, once a day and from this panel.
interface SavedCheck {
    status: 'not_checked' | 'checks_passed' | 'needs_attention';
    checks: Check[];
    trigger: '' | 'saved' | 'daily' | 'manual';
    checked_at: string | null;
    pending: boolean;
}

const triggerText: Record<SavedCheck['trigger'], string> = {
    '': '',
    saved: 'after settings were saved',
    daily: 'by the daily check',
    manual: 'from this page'
};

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
    // Set while an edit is unsaved: the saved result describes the saved
    // settings, so the page says so.
    resetKey?: string;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { data, mutate: reload } = useSWR<
        ServerResponseOne<SavedCheck>,
        Error
    >(platformCheckKey(providerId), {
        // While a test asked for by a save is due, look again shortly.
        refreshInterval: (latest) => (latest?.data?.pending ? 3000 : 0)
    });
    const saved = data?.data;
    async function test() {
        setBusy(true);
        setError('');
        try {
            const r = await API.post<SavedCheck, object>(
                `platform-provider/providers/${providerId}/checks`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (!r.success)
                setError(r.message || 'Unable to test the saved connection.');
            await reload();
        } catch {
            setError(
                'Connection test could not finish. Retry when the service is available.'
            );
        } finally {
            setBusy(false);
        }
    }
    const checks = (saved?.checks ?? []).filter((c) =>
        profile.visibleChecks.includes(c.id)
    );
    const passed =
        profile.requiredChecks.every((id) =>
            checks.some((c) => c.id === id && c.status === 'pass')
        ) && !checks.some((c) => c.status === 'fail');
    const warnings = checks.filter((c) => c.status === 'warn');
    let summary = '';
    if (busy) summary = 'Checking the saved connection…';
    else if (saved?.checked_at) {
        const when = new Date(saved.checked_at).toLocaleString();
        summary = `${passed ? profile.passedMessage : 'Setup needs attention. Review the connection checks below.'} Last checked ${when} ${triggerText[saved.trigger]}.`;
    } else if (saved?.pending) summary = 'A connection test is about to run.';
    else if (saved) summary = 'Not checked yet.';
    if (!diagnosticsTarget) return null;
    return createPortal(
        <section
            className="rounded-lg border bg-card p-5 space-y-4"
            aria-label="Connection test"
        >
            <h3 className="font-semibold">Connection test</h3>
            <p className="text-sm text-muted-foreground">
                Checks the saved connection and resident sign-in setup. It runs
                on its own after settings are saved and once a day. It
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
            <p role="status">{error || summary}</p>
            {saved?.pending && saved.checked_at && !busy && (
                <p className="text-sm text-muted-foreground">
                    Settings were saved since; a new test runs shortly.
                </p>
            )}
            {resetKey !== undefined && !ready && saved?.checked_at && (
                <p className="text-sm text-muted-foreground">
                    These results are for the saved settings.
                </p>
            )}
            {warnings.map((c) => (
                <p key={c.id} className="text-sm font-medium text-orange-700">
                    {c.message}
                </p>
            ))}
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
