import { createPortal } from 'react-dom';
import type { ComponentType } from 'react';
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import API from '@/api/api';
import type { ServerResponseMany } from '@/types';
import { useFacilities } from '@/features/platform-provider/providers/facilities';
import { requestMessage } from '@/features/platform-provider/providers/requestMessage';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/platform-provider/requestTimeout';
import { Button } from '@/components/ui/button';
import { checkStatusLabel } from '@/features/platform-provider/providers/labels';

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
// The agreement form's fields kept under its details, which open when the
// service says one of them needs correcting.
const detailFields = [
    'customer_reference',
    'contract_reference',
    'counting_rules',
    'reassignment_rules',
    'evidence_reference',
    'verified_on'
];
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
const input =
    'w-full min-w-0 max-w-full rounded-md border border-border bg-background p-2';

export default function PlatformProviderAllocations({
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
    const facilitiesRead = useFacilities();
    const { facilities } = facilitiesRead;
    const subscriptionsRead = useSWR<ServerResponseMany<Subscription>>(
        `/api/platform-provider/subscriptions?provider_id=${providerId}`
    );
    const allocationsRead = useSWR<ServerResponseMany<Allocation>>(
        `/api/platform-provider/allocations?provider_id=${providerId}`
    );
    // Each list picks what the page shows the first time it loads, not
    // merely the first time it's asked for: after a failed first read, a
    // later good one still does. Until the agreements have loaded, a new
    // one can't be saved, since it may duplicate one not shown.
    const agreementsPicked = useRef(false);
    const allocationsPicked = useRef(false);
    const agreementsLoaded = !!subscriptionsRead.data;
    const subscriptions = (subscriptionsRead.data?.data ?? []).filter(
        (row) => row.provider_id === providerId
    );
    const rows = (allocationsRead.data?.data ?? []).filter(
        (row) => row.provider_id === providerId
    );
    const [form, setForm] = useState<Subscription>(() =>
            blankSubscription(providerId)
        ),
        [provider, setProvider] = useState(providerId),
        [facility, setFacility] = useState(0),
        [subscription, setSubscription] = useState(0),
        [quantity, setQuantity] = useState(0),
        [enabled, setEnabled] = useState(false);
    const [checking, setChecking] = useState(false);
    const [testResult, setTestResult] = useState<SetupResult>();
    // The service's errors for each field, from the last save or test.
    const [shownErrors, setShownErrors] = useState<Record<string, string>>({});
    // Open the agreement details when one of them needs filling in; never
    // close them for the admin.
    const detailsRef = useRef<HTMLDetailsElement>(null);
    const detailsNeeded = detailFields.some((k) => shownErrors[k]);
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
    const [busy, setBusy] = useState(false);
    const loading =
        subscriptionsRead.isLoading ||
        allocationsRead.isLoading ||
        facilitiesRead.isLoading;
    // What the last read of agreements, seats and facilities couldn't load;
    // cleared when a later read succeeds.
    const loadError = [
        subscriptionsRead.error && 'Unable to load agreements.',
        allocationsRead.error && 'Unable to load facility seats.',
        facilitiesRead.error && 'Unable to load facilities.'
    ]
        .filter(Boolean)
        .join(' ');
    async function refresh() {
        if (facilitiesRead.error) facilitiesRead.reload();
        await Promise.all([
            subscriptionsRead.mutate(),
            allocationsRead.mutate()
        ]);
    }
    // The first good read picks the agreement and allocation to show; a
    // later one, such as after a save, keeps what the admin chose.
    useEffect(() => {
        if (!subscriptionsRead.data || agreementsPicked.current) return;
        agreementsPicked.current = true;
        setForm(
            subscriptionsRead.data.data.find(
                (row) => row.provider_id === providerId
            ) ?? blankSubscription(providerId)
        );
    }, [subscriptionsRead.data, providerId]);
    // The facility and agreement chosen need the agreements too, or the
    // coverage check clears them; both reads must have succeeded.
    useEffect(() => {
        if (
            !allocationsRead.data ||
            !subscriptionsRead.data ||
            allocationsPicked.current
        )
            return;
        allocationsPicked.current = true;
        const firstRow = allocationsRead.data.data.find(
            (row) => row.provider_id === providerId
        );
        if (firstRow) {
            setFacility(firstRow.facility_id);
            setSubscription(firstRow.subscription_id ?? 0);
            setQuantity(firstRow.quantity);
            setEnabled(firstRow.enabled);
        }
    }, [allocationsRead.data, subscriptionsRead.data, providerId]);
    function choose(p: number, f: number) {
        if (p !== providerId) return;
        setProvider(providerId);
        setFacility(f);
        const a = rows.find((r) => r.provider_id === p && r.facility_id === f);
        setQuantity(a?.quantity ?? 0);
        setSubscription(a?.subscription_id ?? 0);
        setEnabled(f !== 0 && (a?.enabled ?? true));
    }
    function selectRecord(id: number) {
        setShownErrors({});
        setTestResult(undefined);
        setForm(
            subscriptions.find((s) => s.id === id) ??
                blankSubscription(providerId)
        );
    }
    async function saveSubscription() {
        setTestResult(undefined);
        setBusy(true);
        try {
            const r = await API.put<Subscription, Subscription>(
                'platform-provider/subscriptions',
                { ...form, provider_id: providerId }
            );
            setShownErrors(
                (r.data as { field_errors?: Record<string, string> })
                    ?.field_errors ?? {}
            );
            if (r.success && r.type === 'one') {
                setForm(r.data);
                toast.success(
                    r.data.policy === 'unverified'
                        ? 'Agreement saved with seat reuse not confirmed. Seats will not be automatically returned for reuse.'
                        : 'Agreement and vendor-confirmed seat reuse saved.'
                );
                await refresh();
            } else
                toast.error(requestMessage(r, 'Unable to save the agreement.'));
        } finally {
            setBusy(false);
        }
    }
    async function testSetup() {
        setTestResult(undefined);
        setChecking(true);
        setBusy(true);
        try {
            const r = await API.post<SetupResult, Subscription>(
                'platform-provider/subscriptions/test',
                form,
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (r.success && r.type === 'one') {
                setTestResult(r.data);
                setShownErrors(r.data.field_errors ?? {});
            } else
                toast.error(
                    requestMessage(r, 'The setup test could not be completed.')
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
    async function saveAllocation() {
        setTestResult(undefined);
        if (!facility || !selected) {
            toast.error(
                !facility
                    ? 'Select a facility before saving seats.'
                    : 'Select a purchase agreement before saving seats.'
            );
            return;
        }
        setBusy(true);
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
            if (r.success) {
                toast.success('Facility seats saved.');
                await refresh();
            } else toast.error(requestMessage(r, 'Unable to save allocation.'));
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
                        <Select
                            disabled={busy || loading}
                            value={String(form.id)}
                            onValueChange={(v) => selectRecord(Number(v))}
                        >
                            <SelectTrigger aria-label="Purchase agreement">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="0">New agreement</SelectItem>
                                {subscriptions.map((s) => (
                                    <SelectItem key={s.id} value={String(s.id)}>
                                        {providers.find(
                                            (p) => p.id === s.provider_id
                                        )?.name ?? s.provider_id}{' '}
                                        · {s.product || `Agreement ${s.id}`} ·{' '}
                                        {s.contract_reference ||
                                            'Reference pending'}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </label>
                    <fieldset
                        disabled={busy || loading}
                        className="space-y-4"
                        onChange={() => setTestResult(undefined)}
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
                                <Select
                                    value={form.policy}
                                    disabled={busy || loading}
                                    onValueChange={(v) => {
                                        setTestResult(undefined);
                                        setForm({
                                            ...form,
                                            policy: v as LicensePolicy,
                                            vendor_confirmed:
                                                v === 'unverified'
                                                    ? false
                                                    : form.vendor_confirmed
                                        });
                                    }}
                                >
                                    <SelectTrigger aria-label="Seat reuse">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="unverified">
                                            Not confirmed
                                        </SelectItem>
                                        <SelectItem value="non_reusable">
                                            One resident per seat
                                        </SelectItem>
                                        <SelectItem value="term_reusable">
                                            Can be reassigned during the license
                                            term
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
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
                                fields are not imported from the platform.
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
                    <fieldset disabled={busy || loading} className="space-y-4">
                        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-1">
                                <span>Learning platform</span>
                                <p className="font-medium">{providerName}</p>
                            </div>
                            <label className="grid min-w-0 gap-1">
                                Facility
                                <Select
                                    value={facility ? String(facility) : ''}
                                    disabled={busy || loading}
                                    onValueChange={(v) =>
                                        choose(provider, Number(v))
                                    }
                                >
                                    <SelectTrigger aria-label="Facility">
                                        <SelectValue placeholder="Select facility" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {coveredFacilities.map((f) => (
                                            <SelectItem
                                                key={f.id}
                                                value={String(f.id)}
                                            >
                                                {f.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </label>
                            <label className="grid min-w-0 gap-1">
                                Purchase agreement
                                <Select
                                    value={
                                        subscription ? String(subscription) : ''
                                    }
                                    disabled={busy || loading}
                                    onValueChange={(v) => {
                                        const id = Number(v);
                                        setSubscription(id);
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
                                    <SelectTrigger aria-label="Purchase agreement for this facility">
                                        <SelectValue placeholder="Select agreement" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {subscriptions
                                            .filter(
                                                (s) =>
                                                    s.provider_id ===
                                                        provider &&
                                                    s.covered_facility_ids.includes(
                                                        facility
                                                    )
                                            )
                                            .map((s) => (
                                                <SelectItem
                                                    key={s.id}
                                                    value={String(s.id)}
                                                >
                                                    {s.product ||
                                                        `Agreement ${s.id}`}{' '}
                                                    ·{' '}
                                                    {s.contract_reference ||
                                                        'Reference pending'}{' '}
                                                    · {s.quantity - s.allocated}{' '}
                                                    unallocated
                                                </SelectItem>
                                            ))}
                                    </SelectContent>
                                </Select>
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
