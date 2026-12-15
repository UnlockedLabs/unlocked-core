import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import API from '@/api/api';
import type { ServerResponseOne } from '@/types';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import type { LMSProviderProfile } from '@/lms/providers/types';
import { checkStatusLabel } from '@/lms/providers/labels';
import { platformCheckKey } from '@/lms/providers/platformCheck';
import { requestMessage } from '@/lms/providers/requestMessage';

interface Check {
    id: string;
    label: string;
    status: string;
    message: string;
}

// The platform's last connection test, which the platform provider runs
// after its settings are saved, once a day and from this panel.
interface SavedCheck {
    status:
        | 'not_checked'
        | 'checks_passed'
        | 'checks_passed_with_warnings'
        | 'needs_attention';
    checks: Check[];
    trigger: '' | 'saved' | 'daily' | 'manual';
    checked_at: string | null;
    pending: boolean;
}

// How long the panel looks for a newer result after a failed run: as long
// as the worker's test of a platform can take.
const LOOK_AFTER_FAILURE_MS = 60_000;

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
    blocked = '',
    unsaved = false
}: {
    diagnosticsTarget: HTMLElement | null;
    providerId: number;
    profile: LMSProviderProfile;
    // Why the test can't run yet, such as an address not saved; empty when
    // it can.
    blocked?: string;
    // Set while an edit is unsaved: the saved result describes the saved
    // settings, so the page says so.
    unsaved?: boolean;
}) {
    const [busy, setBusy] = useState(false);
    // A failed run's message, kept until a newer result than the one shown
    // when it failed arrives. Until lookUntil the panel looks for one, such
    // as the result of a test already running when the button was pressed.
    const [error, setError] = useState<{
        text: string;
        shownAt: string | null;
        lookUntil: number;
    } | null>(null);
    const {
        data,
        error: loadError,
        mutate: reload
    } = useSWR<ServerResponseOne<SavedCheck>, Error>(
        platformCheckKey(providerId),
        {
            // While a test asked for by a save is due, or a failed run waits
            // for a newer result, look again shortly.
            refreshInterval: (latest) =>
                latest?.data?.pending ||
                (error?.shownAt === (latest?.data?.checked_at ?? null) &&
                    Date.now() < error.lookUntil)
                    ? 3000
                    : 0
        }
    );
    const saved = data?.data;
    const shownAt = saved?.checked_at ?? null;
    const looking =
        !!saved?.pending ||
        (!!error && error.shownAt === shownAt && Date.now() < error.lookUntil);
    // SWR stops polling once a read fails, and the app turns its retries
    // off, so while a result is awaited a failed read is retried here.
    useEffect(() => {
        if (!loadError || !looking) return;
        const retry = setTimeout(() => void reload(), 3000);
        return () => clearTimeout(retry);
    }, [loadError, looking, reload]);
    async function test() {
        setBusy(true);
        setError(null);
        try {
            const r = await API.post<SavedCheck, object>(
                `platform-provider/providers/${providerId}/checks`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (!r.success)
                setError({
                    text: requestMessage(
                        r,
                        'Unable to test the saved connection.'
                    ),
                    shownAt,
                    lookUntil: Date.now() + LOOK_AFTER_FAILURE_MS
                });
            await reload();
        } catch {
            setError({
                text: 'Connection test could not finish. Retry when the service is available.',
                shownAt,
                lookUntil: Date.now() + LOOK_AFTER_FAILURE_MS
            });
        } finally {
            setBusy(false);
        }
    }
    const errorText = error?.shownAt === shownAt ? error.text : '';
    // Checks this platform's page doesn't list are still shown when they
    // fail or warn, so a result always says why it needs attention.
    const checks = (saved?.checks ?? []).filter(
        (c) =>
            profile.visibleChecks.includes(c.id) ||
            c.status === 'fail' ||
            c.status === 'warn'
    );
    const passed =
        (saved?.status === 'checks_passed' ||
            saved?.status === 'checks_passed_with_warnings') &&
        profile.requiredChecks.every((id) =>
            checks.some((c) => c.id === id && c.status === 'pass')
        ) &&
        !checks.some((c) => c.status === 'fail');
    const warnings = checks.filter((c) => c.status === 'warn');
    let summary = '';
    if (busy) summary = 'Checking the saved connection…';
    else if (saved?.checked_at) {
        const when = new Date(saved.checked_at).toLocaleString();
        const result = !passed
            ? 'Setup needs attention. Review the connection checks below.'
            : warnings.length > 0
              ? `${profile.passedMessage} Review the warning below.`
              : profile.passedMessage;
        summary = `${result} Last checked ${when} ${triggerText[saved.trigger]}.`;
    } else if (saved?.pending) summary = 'A connection test is about to run.';
    else if (saved) summary = 'Not checked yet.';
    else if (loadError)
        summary =
            'Unable to load the last connection test. Reload the page; if it keeps happening, the platform provider service may be down.';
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
                disabled={busy || !!blocked}
                variant="brand"
                onClick={() => void test()}
            >
                Test connection and sign-in
            </Button>
            {blocked && (
                <p className="text-sm text-muted-foreground">{blocked}</p>
            )}
            <p role="status">{errorText || summary}</p>
            {loadError && saved && (
                <p className="text-sm text-muted-foreground">
                    {looking
                        ? 'The latest result could not be loaded; trying again.'
                        : 'The latest result could not be loaded. Reload the page to try again.'}
                </p>
            )}
            {saved?.pending && saved.checked_at && !busy && (
                <p className="text-sm text-muted-foreground">
                    Settings were saved since; a new test runs shortly.
                </p>
            )}
            {unsaved && saved?.checked_at && (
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
