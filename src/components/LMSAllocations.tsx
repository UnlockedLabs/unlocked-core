import { createPortal } from 'react-dom';
import type { ComponentType } from 'react';
import { useEffect, useRef, useState } from 'react';
import API from '@/api/api';
import { loadAllFacilities } from '@/lms/providers/facilities';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import { checkStatusLabel } from '@/lms/providers/labels';

type LicensePolicy = 'unverified' | 'non_reusable' | 'term_reusable';
interface Choice {
    id: number;
    name: string;
}
interface Allocation {
    id: number;
    provider_id: number;
    facility_id: number;
    subscription_id: number | null;
    quantity: number;
    policy: LicensePolicy;
    starts_at: string | null;
    ends_at: string | null;
    enabled: boolean;
}
interface Subscription {
    id: number;
    provider_id: number;
    customer_reference: string;
    contract_reference: string;
    product: string;
    quantity: number;
    policy: LicensePolicy;
    starts_at: string | null;
    ends_at: string | null;
    renewal_on: string | null;
    renewal_notes: string;
    counting_rules: string;
    reassignment_rules: string;
    evidence_reference: string;
    verified_on: string | null;
    vendor_confirmed: boolean;
    covered_facility_ids: number[];
    allocated: number;
    verified_by?: number | null;
    updated_at?: string;
}
interface SetupResult {
    status: string;
    checked_at: string;
    field_errors: Record<string, string>;
    checks: { id: string; label: string; status: string; message: string }[];
}
// The agreement details a confirmed seat policy must record, as the platform
// provider requires.
const verifiedDetails = [
    'customer_reference',
    'contract_reference',
    'counting_rules',
    'reassignment_rules',
    'evidence_reference',
    'verified_on'
] as const;

function subscriptionErrors(s: Subscription): Record<string, string> {
    const e: Record<string, string> = {};
    if (!s.provider_id) e.provider_id = 'Select a learning platform.';
    if (!Number.isInteger(s.quantity) || s.quantity < 0)
        e.quantity = 'Purchased seats must be zero or a positive whole number.';
    if (s.ends_at && (!s.starts_at || s.ends_at <= s.starts_at))
        e.ends_at = 'Expiration must be after the agreement start.';
    if (s.verified_on && dateValue(s.verified_on) > localToday())
        e.verified_on = 'Verification date cannot be in the future.';
    if (s.policy !== 'unverified') {
        if (!s.starts_at) e.starts_at = 'Enter the agreement start.';
        if (!s.ends_at) e.ends_at = 'Enter the agreement expiration.';
        if (!s.covered_facility_ids.length)
            e.covered_facility_ids =
                'Select the facilities covered by this agreement.';
        if (!s.vendor_confirmed)
            e.vendor_confirmed =
                'Confirm that the rules were checked against vendor evidence.';
        for (const key of verifiedDetails)
            if (!s[key]?.trim())
                e[key] = 'Required for a confirmed seat policy.';
    }
    return e;
}
const blankSubscription = (providerId: number): Subscription => ({
    id: 0,
    provider_id: providerId,
    customer_reference: '',
    contract_reference: '',
    product: '',
    quantity: 0,
    policy: 'unverified',
    starts_at: null,
    ends_at: null,
    renewal_on: null,
    renewal_notes: '',
    counting_rules: '',
    reassignment_rules: '',
    evidence_reference: '',
    verified_on: null,
    vendor_confirmed: false,
    covered_facility_ids: [],
    allocated: 0
});
const policyName = (p: string) =>
    p === 'term_reusable'
        ? 'Can be reassigned during the license term'
        : p === 'non_reusable'
          ? 'One resident per seat'
          : 'Not confirmed';
// Agreement dates are calendar days (YYYY-MM-DD): the platform provider reads
// each in the covered facility's own timezone.
const dateValue = (v: string | null) => v?.slice(0, 10) ?? '';
const calendarDate = (v: string) => v || null;
const localToday = () => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const input =
    'w-full min-w-0 max-w-full rounded-md border border-border bg-background p-2';

export default function LMSAllocations({
    diagnosticsTarget,
    providerId,
    providerName,
    ResidentFeatures
}: {
    diagnosticsTarget: HTMLElement | null;
    providerId: number;
    providerName: string;
    ResidentFeatures?: ComponentType<{ allocationId: number }>;
}) {
    const providers: Choice[] = [{ id: providerId, name: providerName }];
    const [facilities, setFacilities] = useState<Choice[]>([]);
    // Each list picks what the page shows the first time it loads, not
    // merely the first time it's asked for: after a failed first read, a
    // later good one still does. Until the agreements have loaded, a new
    // one can't be saved, since it may duplicate one not shown.
    const agreementsPicked = useRef(false);
    const allocationsPicked = useRef(false);
    const [agreementsLoaded, setAgreementsLoaded] = useState(false);
    const [subscriptions, setSubscriptions] = useState<Subscription[]>([]),
        [rows, setRows] = useState<Allocation[]>([]);
    const [form, setForm] = useState<Subscription>(() =>
            blankSubscription(providerId)
        ),
        [provider, setProvider] = useState(providerId),
        [facility, setFacility] = useState(0),
        [subscription, setSubscription] = useState(0),
        [quantity, setQuantity] = useState(0),
        [enabled, setEnabled] = useState(false);
    const [checking, setChecking] = useState(false);
    const [testMessage, setTestMessage] = useState('');
    const [touched, setTouched] = useState(false),
        [allocationTouched, setAllocationTouched] = useState(false),
        [testResult, setTestResult] = useState<SetupResult>();
    const errors = subscriptionErrors(form);
    const shownErrors: Record<string, string> = touched
        ? { ...errors, ...testResult?.field_errors }
        : {};
    // Open the agreement details when one of them needs filling in; never
    // close them for the admin.
    const detailsRef = useRef<HTMLDetailsElement>(null);
    const detailsNeeded = verifiedDetails.some((k) => shownErrors[k]);
    useEffect(() => {
        if (detailsNeeded && detailsRef.current) detailsRef.current.open = true;
    }, [detailsNeeded]);
    const fieldError = (key: string) =>
        shownErrors[key] ? (
            <p
                className="text-sm text-destructive"
                id={`subscription-${key}-error`}
            >
                {shownErrors[key]}
            </p>
        ) : null;
    const [busy, setBusy] = useState(false),
        [loading, setLoading] = useState(true),
        [subscriptionMessage, setSubscriptionMessage] = useState(''),
        [allocationMessage, setAllocationMessage] = useState(''),
        // What the last read of agreements and seats couldn't load; cleared
        // when a later read succeeds.
        [loadError, setLoadError] = useState('');
    async function refresh() {
        const [s, a] = await Promise.all([
            API.get<Subscription>(
                `platform-provider/subscriptions?provider_id=${providerId}`
            ),
            API.get<Allocation>(
                `platform-provider/allocations?provider_id=${providerId}`
            )
        ]);
        const errors: string[] = [];
        if (s.success && s.type === 'many')
            setSubscriptions(
                s.data.filter((row) => row.provider_id === providerId)
            );
        else errors.push(s.message || 'Unable to load agreements.');
        if (a.success && a.type === 'many')
            setRows(a.data.filter((row) => row.provider_id === providerId));
        else errors.push(a.message || 'Unable to load facility seats.');
        setLoadError(errors.join(' '));
        // The first good read picks the agreement and allocation to show; a
        // later one, such as after a save, keeps what the admin chose.
        if (s.success && s.type === 'many') {
            setAgreementsLoaded(true);
            if (!agreementsPicked.current) {
                agreementsPicked.current = true;
                setForm(
                    s.data.find((row) => row.provider_id === providerId) ??
                        blankSubscription(providerId)
                );
            }
        }
        let firstRow: Allocation | undefined;
        // The facility and agreement chosen need the agreements too, or the
        // coverage check clears them; both reads must have succeeded.
        if (
            a.success &&
            a.type === 'many' &&
            s.success &&
            s.type === 'many' &&
            !allocationsPicked.current
        ) {
            allocationsPicked.current = true;
            firstRow = a.data.find((row) => row.provider_id === providerId);
        }
        if (firstRow) {
            setFacility(firstRow.facility_id);
            setSubscription(firstRow.subscription_id ?? 0);
            setQuantity(firstRow.quantity);
            setEnabled(firstRow.enabled);
        }
    }
    // Every facility, page by page: a deployment can have more than one
    // page of them.
    useEffect(() => {
        void Promise.all([
            refresh(),
            loadAllFacilities().then((all) => {
                if (all) setFacilities(all);
                else setSubscriptionMessage('Unable to load facilities.');
            })
        ]).finally(() => setLoading(false));
        // Loads once when the page opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    function choose(p: number, f: number) {
        if (p !== providerId) return;
        setProvider(providerId);
        setFacility(f);
        const a = rows.find((r) => r.provider_id === p && r.facility_id === f);
        setQuantity(a?.quantity ?? 0);
        setSubscription(a?.subscription_id ?? 0);
        setEnabled(f !== 0 && (a?.enabled ?? true));
        setAllocationMessage('');
    }
    function selectRecord(id: number) {
        setTouched(false);
        setTestResult(undefined);
        setForm(
            subscriptions.find((s) => s.id === id) ??
                blankSubscription(providerId)
        );
        setSubscriptionMessage('');
    }
    async function saveSubscription() {
        setTouched(true);
        setTestResult(undefined);
        if (form.provider_id !== providerId || Object.keys(errors).length) {
            setSubscriptionMessage(
                'Correct the highlighted fields before saving.'
            );
            return;
        }
        setBusy(true);
        setSubscriptionMessage('');
        try {
            const r = await API.put<Subscription, Subscription>(
                'platform-provider/subscriptions',
                { ...form, provider_id: providerId }
            );
            if (r.success && r.type === 'one') {
                setForm(r.data);
                setSubscriptionMessage(
                    r.data.policy === 'unverified'
                        ? 'Agreement saved with seat reuse not confirmed. Seats will not be automatically returned for reuse.'
                        : 'Agreement and vendor-confirmed seat reuse saved.'
                );
                await refresh();
            } else
                setSubscriptionMessage(
                    r.message || 'Unable to save the agreement.'
                );
        } finally {
            setBusy(false);
        }
    }
    async function testSetup() {
        setTouched(true);
        setTestResult(undefined);
        setTestMessage('');
        if (Object.keys(errors).length) {
            setTestResult({
                status: 'needs_attention',
                checked_at: new Date().toISOString(),
                field_errors: errors,
                checks: [
                    {
                        id: 'form',
                        label: 'Agreement field validation',
                        status: 'fail',
                        message:
                            'Correct the highlighted fields before testing the platform connection.'
                    }
                ]
            });
            return;
        }
        setChecking(true);
        setBusy(true);
        try {
            const r = await API.post<SetupResult, Subscription>(
                'platform-provider/subscriptions/test',
                form,
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (r.success && r.type === 'one') setTestResult(r.data);
            else
                setTestMessage(
                    r.message || 'The setup test could not be completed.'
                );
        } finally {
            setChecking(false);
            setBusy(false);
        }
    }
    const coveredFacilities = facilities.filter((f) =>
        subscriptions.some(
            (s) =>
                s.provider_id === provider &&
                s.covered_facility_ids.includes(f.id)
        )
    );
    useEffect(() => {
        if (
            !loading &&
            facility &&
            !subscriptions.some(
                (s) =>
                    s.provider_id === provider &&
                    s.covered_facility_ids.includes(facility)
            )
        ) {
            setFacility(0);
            setSubscription(0);
            setQuantity(0);
            setEnabled(false);
        }
    }, [subscriptions, provider, facility, loading]);
    // The chosen agreement counts only while it covers the facility, as the
    // agreement picker lists them; one that no longer does is cleared, so
    // the admin picks another before saving seats.
    const selected = subscriptions.find(
        (s) =>
            s.id === subscription &&
            s.provider_id === provider &&
            s.covered_facility_ids.includes(facility)
    );
    useEffect(() => {
        if (!loading && subscription && !selected) setSubscription(0);
    }, [loading, subscription, selected]);
    // The agreement as last saved, for its summary: the form may hold edits.
    const savedAgreement = subscriptions.find((s) => s.id === form.id);
    const currentAllocation = rows.find(
        (a) => a.provider_id === provider && a.facility_id === facility
    );
    const maxAllocation = selected
        ? selected.quantity -
          selected.allocated +
          (currentAllocation?.subscription_id === selected.id
              ? currentAllocation.quantity
              : 0)
        : 0;
    // A covered facility must be given seats; unchecking "Available to
    // this facility" pauses it instead.
    const allocationError =
        !Number.isInteger(quantity) || quantity < 1
            ? 'Assign at least 1 seat to this facility.'
            : selected && quantity > maxAllocation
              ? `This agreement can fund at most ${maxAllocation} seats for this facility without exceeding its purchased total.`
              : '';
    async function saveAllocation() {
        setTestResult(undefined);
        if (!facility || !selected) {
            setAllocationMessage(
                !facility
                    ? 'Select a facility before saving seats.'
                    : 'Select a purchase agreement before saving seats.'
            );
            return;
        }
        setAllocationTouched(true);
        if (allocationError) {
            setAllocationMessage('');
            return;
        }
        setBusy(true);
        setAllocationMessage('');
        try {
            const body = {
                provider_id: provider,
                facility_id: facility,
                subscription_id: subscription,
                quantity,
                enabled
            };
            const r = await API.put<Allocation, typeof body>(
                'platform-provider/allocations',
                body
            );
            setAllocationMessage(
                r.success
                    ? 'Facility seats saved.'
                    : r.message || 'Unable to save allocation.'
            );
            if (r.success) await refresh();
        } finally {
            setBusy(false);
        }
    }
    const textFields: [
        keyof Pick<
            Subscription,
            'customer_reference' | 'contract_reference' | 'product'
        >,
        string
    ][] = [
        ['customer_reference', 'Vendor customer / account reference'],
        ['contract_reference', 'Contract or order number'],
        ['product', 'Agreement name (as on the contract), optional']
    ];
    const noteFields: [
        keyof Pick<
            Subscription,
            | 'counting_rules'
            | 'reassignment_rules'
            | 'renewal_notes'
            | 'evidence_reference'
        >,
        string
    ][] = [
        ['counting_rules', 'Vendor counting rules'],
        ['reassignment_rules', 'Vendor reassignment rules'],
        ['renewal_notes', 'Renewal terms / notice requirements'],
        [
            'evidence_reference',
            'Contract evidence — document link or record reference'
        ]
    ];
    const dates: [
        keyof Pick<
            Subscription,
            'starts_at' | 'ends_at' | 'renewal_on' | 'verified_on'
        >,
        string
    ][] = [
        ['starts_at', 'Agreement starts'],
        ['ends_at', 'License ends (access stops on this date)'],
        ['renewal_on', 'Renewal / review date'],
        ['verified_on', 'Vendor rules verified on']
    ];
    return (
        <>
            <div className="space-y-6">
                <section className="rounded-lg border bg-card p-5 space-y-4">
                    <h2 className="text-lg font-semibold">
                        Seats and license · {providerName}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                        Record purchased seats and the reuse rules in your
                        vendor agreement.
                    </p>
                    {loadError && (
                        <p
                            role="alert"
                            className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                        >
                            {loadError}
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void refresh()}
                            >
                                Retry
                            </Button>
                        </p>
                    )}
                    <label className="grid gap-1 max-w-xl">
                        Purchase agreement
                        <select
                            className={input}
                            disabled={busy || loading}
                            value={form.id}
                            onChange={(e) =>
                                selectRecord(Number(e.target.value))
                            }
                        >
                            <option value={0}>New agreement</option>
                            {subscriptions.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {providers.find(
                                        (p) => p.id === s.provider_id
                                    )?.name ?? s.provider_id}{' '}
                                    · {s.product || `Agreement ${s.id}`} ·{' '}
                                    {s.contract_reference ||
                                        'Reference pending'}
                                </option>
                            ))}
                        </select>
                    </label>
                    <fieldset
                        disabled={busy || loading}
                        className="space-y-4"
                        onChange={() => {
                            setTouched(true);
                            setTestResult(undefined);
                        }}
                    >
                        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-1">
                                <span>Learning platform</span>
                                <p className="font-medium">{providerName}</p>
                            </div>
                            {textFields
                                .filter(([key]) => key === 'product')
                                .map(([key, label]) => (
                                    <label
                                        className="grid min-w-0 gap-1"
                                        key={key}
                                    >
                                        {label}
                                        <input
                                            className={input}
                                            maxLength={4000}
                                            aria-invalid={!!shownErrors[key]}
                                            aria-describedby={
                                                shownErrors[key]
                                                    ? `subscription-${key}-error`
                                                    : undefined
                                            }
                                            value={form[key]}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    [key]: e.target.value
                                                })
                                            }
                                        />
                                        {fieldError(key)}
                                    </label>
                                ))}
                            <label className="grid min-w-0 gap-1">
                                Purchased seats
                                <input
                                    className={input}
                                    type="number"
                                    min={0}
                                    step={1}
                                    aria-invalid={!!shownErrors.quantity}
                                    value={form.quantity}
                                    onChange={(e) =>
                                        setForm({
                                            ...form,
                                            quantity: Number(e.target.value)
                                        })
                                    }
                                />
                                {fieldError('quantity')}
                            </label>
                            <label className="grid min-w-0 gap-1">
                                Seat reuse
                                <select
                                    className={input}
                                    value={form.policy}
                                    onChange={(e) =>
                                        setForm({
                                            ...form,
                                            policy: e.target
                                                .value as LicensePolicy,
                                            vendor_confirmed:
                                                e.target.value === 'unverified'
                                                    ? false
                                                    : form.vendor_confirmed
                                        })
                                    }
                                >
                                    <option value="unverified">
                                        Not confirmed
                                    </option>
                                    <option value="non_reusable">
                                        One resident per seat
                                    </option>
                                    <option value="term_reusable">
                                        Can be reassigned during the license
                                        term
                                    </option>
                                </select>
                            </label>
                            {dates
                                .filter(
                                    ([key]) =>
                                        key === 'starts_at' || key === 'ends_at'
                                )
                                .map(([key, label]) => (
                                    <label
                                        className="grid min-w-0 gap-1"
                                        key={key}
                                    >
                                        {label}
                                        <input
                                            className={input}
                                            type="date"
                                            aria-invalid={!!shownErrors[key]}
                                            aria-describedby={
                                                shownErrors[key]
                                                    ? `subscription-${key}-error`
                                                    : undefined
                                            }
                                            value={dateValue(form[key])}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    [key]: calendarDate(
                                                        e.target.value
                                                    )
                                                })
                                            }
                                        />
                                        {fieldError(key)}
                                    </label>
                                ))}
                        </div>
                        <details
                            className="rounded-md border p-3"
                            ref={detailsRef}
                        >
                            <summary className="cursor-pointer font-medium">
                                {form.policy === 'unverified'
                                    ? 'Agreement details (optional)'
                                    : 'Agreement details (required for a confirmed seat policy)'}
                            </summary>
                            <p className="text-sm text-muted-foreground mt-2">
                                Manual records from the vendor agreement. These
                                fields are not imported from the LMS.
                            </p>
                            <div className="grid min-w-0 gap-3 sm:grid-cols-2 mt-3">
                                {textFields
                                    .filter(([key]) => key !== 'product')
                                    .map(([key, label]) => (
                                        <label
                                            className="grid min-w-0 gap-1"
                                            key={key}
                                        >
                                            {label}
                                            <input
                                                className={input}
                                                maxLength={4000}
                                                aria-invalid={
                                                    !!shownErrors[key]
                                                }
                                                aria-describedby={
                                                    shownErrors[key]
                                                        ? `subscription-${key}-error`
                                                        : undefined
                                                }
                                                value={form[key]}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        [key]: e.target.value
                                                    })
                                                }
                                            />
                                            {fieldError(key)}
                                        </label>
                                    ))}
                                {dates
                                    .filter(
                                        ([key]) =>
                                            key !== 'starts_at' &&
                                            key !== 'ends_at'
                                    )
                                    .map(([key, label]) => (
                                        <label
                                            className="grid min-w-0 gap-1"
                                            key={key}
                                        >
                                            {label}
                                            <input
                                                className={input}
                                                type="date"
                                                aria-invalid={
                                                    !!shownErrors[key]
                                                }
                                                aria-describedby={
                                                    shownErrors[key]
                                                        ? `subscription-${key}-error`
                                                        : undefined
                                                }
                                                value={dateValue(form[key])}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        [key]: calendarDate(
                                                            e.target.value
                                                        )
                                                    })
                                                }
                                            />
                                            {fieldError(key)}
                                        </label>
                                    ))}
                                {noteFields.map(([key, label]) => (
                                    <label
                                        className="grid min-w-0 gap-1"
                                        key={key}
                                    >
                                        {label}
                                        <textarea
                                            className={input}
                                            rows={3}
                                            maxLength={4000}
                                            aria-invalid={!!shownErrors[key]}
                                            aria-describedby={
                                                shownErrors[key]
                                                    ? `subscription-${key}-error`
                                                    : undefined
                                            }
                                            value={form[key]}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    [key]: e.target.value
                                                })
                                            }
                                        />
                                        {fieldError(key)}
                                    </label>
                                ))}
                            </div>
                        </details>
                        <fieldset className="rounded-md border p-3 space-y-2">
                            <legend className="px-1 font-medium">
                                Facilities covered by the agreement
                            </legend>
                            <div className="grid gap-2 sm:grid-cols-2">
                                {facilities.map((f) => (
                                    <label
                                        className="flex gap-2 items-start"
                                        key={f.id}
                                    >
                                        <input
                                            className="mt-1"
                                            type="checkbox"
                                            disabled={rows.some(
                                                (a) =>
                                                    a.subscription_id ===
                                                        form.id &&
                                                    a.facility_id === f.id
                                            )}
                                            checked={form.covered_facility_ids.includes(
                                                f.id
                                            )}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    covered_facility_ids: e
                                                        .target.checked
                                                        ? [
                                                              ...form.covered_facility_ids,
                                                              f.id
                                                          ]
                                                        : form.covered_facility_ids.filter(
                                                              (id) =>
                                                                  id !== f.id
                                                          )
                                                })
                                            }
                                        />
                                        {f.name}
                                    </label>
                                ))}
                            </div>
                            {fieldError('covered_facility_ids')}
                            <p className="text-sm text-muted-foreground">
                                Save coverage changes to update the facility
                                choices below. A facility with seats from this
                                agreement can&apos;t be removed from it. Seats
                                and resident enrollments are kept.
                            </p>
                        </fieldset>
                        <label className="flex gap-2 items-start">
                            <input
                                className="mt-1"
                                type="checkbox"
                                disabled={form.policy === 'unverified'}
                                checked={form.vendor_confirmed}
                                onChange={(e) =>
                                    setForm({
                                        ...form,
                                        vendor_confirmed: e.target.checked
                                    })
                                }
                            />
                            I verified the counting and reassignment rules
                            against the vendor agreement or written vendor
                            confirmation.
                        </label>
                        {fieldError('vendor_confirmed')}
                        <details>
                            <summary className="cursor-pointer text-sm">
                                How seat rules work
                            </summary>{' '}
                            <p className="text-sm text-muted-foreground">
                                Confirmed seat reuse requires agreement dates,
                                covered facilities, and confirmation against the
                                vendor terms, and the agreement details.
                                Otherwise save with seat reuse “Not confirmed.”
                                Selecting a policy later does not automatically
                                release historical seats. Rule notes document
                                the agreement; the selected policy controls seat
                                reuse.
                            </p>
                        </details>
                        <Button
                            variant="brand"
                            disabled={!agreementsLoaded}
                            onClick={() => void saveSubscription()}
                        >
                            {busy && !checking ? 'Saving…' : 'Save agreement'}
                        </Button>{' '}
                    </fieldset>
                    <p role="status" aria-live="polite">
                        {subscriptionMessage}
                    </p>
                    {!!form.id && (
                        <p className="text-sm">
                            {savedAgreement?.allocated ?? form.allocated} of{' '}
                            {savedAgreement?.quantity ?? form.quantity}{' '}
                            purchased seats assigned to facilities.{' '}
                            {form.verified_by
                                ? form.verified_on
                                    ? `Vendor rules verified on ${dateValue(form.verified_on)}.`
                                    : 'Vendor rules verified.'
                                : 'Vendor rules have not been verified.'}
                        </p>
                    )}
                </section>

                <section className="rounded-lg border bg-card p-5 space-y-4">
                    <h2 className="text-lg font-semibold">Facility seats</h2>
                    <p className="text-sm text-muted-foreground">
                        Assign seats from a saved agreement to each covered
                        facility.
                    </p>
                    {!subscriptions.length && !loading && (
                        <p>
                            Save an agreement above before assigning seats to a
                            facility.
                        </p>
                    )}
                    <fieldset
                        disabled={busy || loading}
                        className="space-y-4"
                        onChange={() => setAllocationTouched(true)}
                    >
                        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-1">
                                <span>Learning platform</span>
                                <p className="font-medium">{providerName}</p>
                            </div>
                            <label className="grid min-w-0 gap-1">
                                Facility
                                <select
                                    className={input}
                                    value={facility}
                                    onChange={(e) =>
                                        choose(provider, Number(e.target.value))
                                    }
                                >
                                    <option value={0}>Select facility</option>
                                    {coveredFacilities.map((f) => (
                                        <option key={f.id} value={f.id}>
                                            {f.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="grid min-w-0 gap-1">
                                Purchase agreement
                                <select
                                    className={input}
                                    value={subscription}
                                    onChange={(e) => {
                                        const id = Number(e.target.value);
                                        setSubscription(id);
                                        setAllocationMessage('');
                                        // A new allocation starts with the
                                        // agreement's unallocated seats.
                                        const s = subscriptions.find(
                                            (x) => x.id === id
                                        );
                                        if (s && !currentAllocation)
                                            setQuantity(
                                                Math.max(
                                                    s.quantity - s.allocated,
                                                    0
                                                )
                                            );
                                    }}
                                >
                                    <option value={0}>Select agreement</option>
                                    {subscriptions
                                        .filter(
                                            (s) =>
                                                s.provider_id === provider &&
                                                s.covered_facility_ids.includes(
                                                    facility
                                                )
                                        )
                                        .map((s) => (
                                            <option key={s.id} value={s.id}>
                                                {s.product ||
                                                    `Agreement ${s.id}`}{' '}
                                                ·{' '}
                                                {s.contract_reference ||
                                                    'Reference pending'}{' '}
                                                · {s.quantity - s.allocated}{' '}
                                                unallocated
                                            </option>
                                        ))}
                                </select>
                            </label>
                            <label className="grid min-w-0 gap-1">
                                Seats assigned to this facility
                                <input
                                    className={input}
                                    type="number"
                                    min={0}
                                    step={1}
                                    value={quantity}
                                    onChange={(e) =>
                                        setQuantity(Number(e.target.value))
                                    }
                                />
                            </label>
                        </div>
                        {selected && (
                            <div className="rounded-md border p-3 text-sm space-y-1">
                                <p>
                                    Seat reuse:{' '}
                                    <strong>
                                        {policyName(selected.policy)}
                                    </strong>
                                </p>
                                <p>
                                    Agreement term:{' '}
                                    {dateValue(selected.starts_at) ||
                                        'Start pending'}{' '}
                                    to{' '}
                                    {dateValue(selected.ends_at) ||
                                        'Expiration pending'}
                                </p>
                                <p>
                                    {selected.allocated} of {selected.quantity}{' '}
                                    purchased seats assigned to facilities.
                                </p>
                            </div>
                        )}
                        <label className="flex gap-2">
                            <input
                                type="checkbox"
                                disabled={!facility}
                                checked={!!facility && enabled}
                                onChange={(e) => setEnabled(e.target.checked)}
                            />
                            Available to this facility
                        </label>
                        <Button
                            variant="brand"
                            onClick={() => void saveAllocation()}
                        >
                            Save facility seats
                        </Button>
                    </fieldset>
                    {allocationTouched && allocationError && (
                        <p role="alert" className="text-sm text-destructive">
                            {allocationError}
                        </p>
                    )}
                    <p role="status" aria-live="polite">
                        {allocationMessage}
                    </p>
                    {ResidentFeatures &&
                        rows.find(
                            (a) =>
                                a.provider_id === provider &&
                                a.facility_id === facility
                        ) && (
                            <ResidentFeatures
                                key={`${provider}/${facility}`}
                                allocationId={
                                    rows.find(
                                        (a) =>
                                            a.provider_id === provider &&
                                            a.facility_id === facility
                                    )!.id
                                }
                            />
                        )}
                    {!ResidentFeatures && (
                        <p className="text-sm text-muted-foreground">
                            This platform has no resident restrictions to apply.
                        </p>
                    )}
                    <ul className="text-sm space-y-2">
                        {rows.map((a) => (
                            <li key={a.id}>
                                {providers.find((p) => p.id === a.provider_id)
                                    ?.name ?? a.provider_id}{' '}
                                ·{' '}
                                {facilities.find((f) => f.id === a.facility_id)
                                    ?.name ?? a.facility_id}
                                : {a.quantity} seats · {policyName(a.policy)} ·{' '}
                                {a.enabled ? 'Available' : 'Disabled'} ·{' '}
                                {a.subscription_id
                                    ? (subscriptions.find(
                                          (s) => s.id === a.subscription_id
                                      )?.contract_reference ??
                                          '') ||
                                      'Agreement reference pending'
                                    : 'Choose its agreement when editing'}{' '}
                            </li>
                        ))}
                    </ul>
                </section>
            </div>
            {diagnosticsTarget &&
                createPortal(
                    <section
                        className="rounded-lg border bg-card p-5 space-y-4"
                        aria-label="Automated setup checks"
                    >
                        <h2 className="font-semibold">
                            Automated setup checks
                        </h2>
                        <p className="text-sm">
                            Agreement: {form.product || 'New agreement'} ·{' '}
                            {form.id ? 'Saved record' : 'Not saved'}. Edit the
                            agreement in Seats and license above before running
                            these checks.
                        </p>{' '}
                        <Button
                            variant="brand"
                            disabled={busy || loading}
                            onClick={() => void testSetup()}
                        >
                            {checking ? 'Checking…' : 'Test setup'}
                        </Button>
                        <p className="text-sm text-muted-foreground">
                            Checks the agreement currently selected above,
                            including unsaved edits: required fields, license
                            dates, facility coverage, seat assignments, and the
                            saved platform connection. Nothing is saved and no
                            resident accounts, enrollments, or seats are
                            created.
                        </p>
                        <p role="status">{testMessage}</p>{' '}
                        {testResult && (
                            <section
                                className="rounded-md border p-4 space-y-3"
                                aria-live="polite"
                            >
                                <h3 className="font-semibold">
                                    {testResult.status === 'needs_attention'
                                        ? 'Setup needs attention'
                                        : 'Automated checks passed — review manual and untested items'}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                    Checked{' '}
                                    {new Date(
                                        testResult.checked_at
                                    ).toLocaleString()}
                                    . Editing this form clears these results.
                                </p>
                                <details>
                                    <summary className="cursor-pointer">
                                        View detailed checks
                                    </summary>
                                    {testResult.checks.map((c) => (
                                        <div
                                            className={`rounded-md border p-3 ${c.status === 'fail' ? 'border-destructive' : c.status === 'pass' ? 'border-green-600' : ''}`}
                                            key={c.id}
                                        >
                                            <p className="font-medium">
                                                {c.label}:{' '}
                                                {checkStatusLabel(c.status)}
                                            </p>
                                            <p className="text-sm">
                                                {c.message}
                                            </p>
                                        </div>
                                    ))}
                                </details>
                                {testResult.status === 'needs_attention' && (
                                    <p className="text-sm">
                                        Connection and sign-in problems are
                                        fixed in the sections above.
                                    </p>
                                )}
                            </section>
                        )}
                    </section>,
                    diagnosticsTarget
                )}
        </>
    );
}
