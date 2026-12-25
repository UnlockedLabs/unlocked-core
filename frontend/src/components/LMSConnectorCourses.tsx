import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import API from '@/api/api';
import { useFacilities } from '@/features/provider-platforms/providers/facilities';
import { requestMessage } from '@/features/provider-platforms/providers/requestMessage';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/provider-platforms/requestTimeout';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import {
    canSwitchFacility,
    hasPermission,
    ownInstitutionId,
    useAuth
} from '@/auth/useAuth';
import {
    useCourseAccess,
    usePlatformCourses
} from '@/features/provider-platforms/platformCourses';

interface Course {
    id: string;
    name: string;
}
interface Policy {
    course_id: string;
    decision: string;
}
interface Assignment {
    id: number;
    course_id: string;
    user_id: number;
    resident_name: string;
    desired: string;
    observed: string;
}
// user_id is 0 for a whole course's operation, such as a withdrawal's
// suspension, which can only be retried: it keeps the course checked.
interface Operation {
    id: number;
    course_id: string;
    user_id: number;
    action: string;
    status: string;
    message: string;
    attempts: number;
    unresolved: number;
}
interface AccessState {
    policies: Policy[] | null;
    assignments: Assignment[];
    operations: Operation[] | null;
    enabled: boolean;
}
// unresolved_elsewhere counts unmatched records that may be another
// facility's, since that facility approves the course. They're listed but
// don't block activating here.
interface Review {
    token: string;
    affected: number;
    unresolved: number;
    unresolved_elsewhere: number;
    courses: {
        id: string;
        name: string;
        decision: string;
        affected: number;
        unresolved: number;
        unresolved_elsewhere: number;
    }[];
    accounts: UnmatchedAccount[];
    // can_link is false where the platform links accounts itself, such as at
    // a resident's first sign-in; link_residents are the facility's
    // residents with no account on the platform.
    can_link: boolean;
    link_residents: { id: number; name: string; username: string }[];
}
// A platform student account with no single resident link: none, or several
// (residents). One marked not_resident no longer blocks anything.
interface UnmatchedAccount {
    id: string;
    name?: string;
    courses: string[];
    residents: { id: number; name?: string; facility_id: number }[];
    not_resident: boolean;
}

// An action waiting for the admin to confirm it.
interface Confirmation {
    title: string;
    description: string;
    confirmLabel: string;
    run: () => void;
}

export interface CatalogWording {
    heading: string;
    help: string;
    retrieve: string;
    column: string;
    empty: string;
}

const courseWording: CatalogWording = {
    heading: 'Courses residents can use',
    help: "The platform's published courses. Approve the ones residents at this facility may be enrolled in. Approval does not enroll a resident.",
    retrieve: 'Reload courses',
    column: 'Course',
    empty: 'The platform returned no published courses.'
};

export default function LMSConnectorCourses({
    providerId,
    facilityId,
    refreshSignal = 0,
    onLinked,
    wording = courseWording
}: {
    providerId: number;
    facilityId?: number;
    // Changes when the page enrolls a resident or ends access, so the
    // residents' course access shown here is read again.
    refreshSignal?: number;
    // Called once an account is linked, which removes its residents'
    // course assignments, for the page to read its residents again.
    onLinked?: () => void;
    wording?: CatalogWording;
}) {
    const { user } = useAuth();
    // Approving, activating, linking and the operations' buttons need Edit;
    // without it they're hidden, and core refuses them anyway.
    const canEdit =
        !!user &&
        hasPermission(user, { screen: 'learning_platforms', action: 'edit' });
    const [facility, setFacility] = useState(
        facilityId ?? (user && ownInstitutionId(user)) ?? 0
    );
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState<Confirmation>();
    const canChooseFacility =
        !facilityId && user ? canSwitchFacility(user) : false;
    const { facilities } = useFacilities(canChooseFacility);
    const root = `platform-provider/providers/${providerId}`;
    const scopeKey = `${providerId}/${facility}`;
    const scoped = (path: string) => `${root}${path}?facility_id=${facility}`;

    const courseList = usePlatformCourses(providerId, facility);
    const courses = courseList.data;
    // The approval status is kept apart from the course list, so a good
    // status read doesn't hide why the list is missing.
    const access = useCourseAccess<AccessState>(providerId, facility);
    const state = access.data?.data;
    const refreshState = () => access.mutate();

    useEffect(() => {
        if (refreshSignal) void access.mutate();
        // Only a new signal reads again; a scope change reads its own.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshSignal]);

    // A review belongs to the facility it was made for.
    const [reviewed, setReview] = useState<Review & { scope: string }>();
    const review = reviewed?.scope === scopeKey ? reviewed : undefined;
    // The resident chosen for each unmatched account, by account.
    const [chosen, setChosen] = useState<Record<string, string>>({});

    async function reload() {
        setBusy(true);
        try {
            await Promise.all([
                courseList.mutate(),
                facility ? refreshState() : undefined
            ]);
        } finally {
            setBusy(false);
        }
    }
    function decide(course: Course, decision: string) {
        if (decision === 'withdrawn')
            setConfirming({
                title: 'Withdraw approval',
                description: `Withdraw approval for “${course.name}” at this facility? New access will be blocked and suspension of mapped residents’ LMS enrollments will be queued. Learning records will be retained.`,
                confirmLabel: 'Withdraw',
                run: () => void saveDecision(course, decision)
            });
        else void saveDecision(course, decision);
    }
    async function saveDecision(course: Course, decision: string) {
        if (!facility) return;
        setBusy(true);
        setReview(undefined);
        try {
            const response = await API.patch<object, { decision: string }>(
                scoped(`/courses/${encodeURIComponent(course.id)}/approval`),
                { decision },
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success) {
                toast.success(
                    decision === 'withdrawn'
                        ? 'Approval withdrawn. Check suspension status below; LMS suspension is not confirmed until the operation succeeds.'
                        : 'Course approved. Previously suspended enrollments have not been resumed.'
                );
                await refreshState();
            } else
                toast.error(
                    requestMessage(response, 'Could not save course approval.')
                );
        } finally {
            setBusy(false);
        }
    }
    async function reviewEnforcement(keep = false) {
        setBusy(true);
        if (!keep) setReview(undefined);
        try {
            const response = await API.post<Review, object>(
                scoped('/access/review'),
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success && response.type === 'one')
                setReview({ ...response.data, scope: scopeKey });
            else
                toast.error(
                    requestMessage(
                        response,
                        'The enrollment review could not be completed.'
                    )
                );
        } finally {
            setBusy(false);
        }
    }
    function confirmEnable() {
        if (!review || review.unresolved) return;
        setConfirming({
            title: 'Activate course restrictions',
            description: `Activate course restrictions for this facility? ${review.affected} enrollments in courses that are not approved will be queued for suspension. Existing suspended enrollments will stay suspended.`,
            confirmLabel: 'Activate',
            run: () => void enable(review)
        });
    }
    async function enable(review: Review) {
        setBusy(true);
        try {
            const response = await API.post<
                object,
                { token: string; confirm: boolean }
            >(
                scoped('/access/enable'),
                { token: review.token, confirm: true },
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            setReview(undefined);
            if (response.success) {
                toast.success(
                    'Course restrictions activated. Review the suspension operations below.'
                );
                await refreshState();
            } else
                toast.error(
                    requestMessage(
                        response,
                        'Could not activate course restrictions.'
                    )
                );
        } finally {
            setBusy(false);
        }
    }
    function accountChange(
        account: UnmatchedAccount,
        change: 'link' | 'mark' | 'unmark'
    ) {
        const who = account.name
            ? `${account.name} (platform account ${account.id})`
            : `platform account ${account.id}`;
        const resident = review?.link_residents
            .concat(
                account.residents.map((r) => ({
                    id: r.id,
                    name: r.name ?? '',
                    username: ''
                }))
            )
            .find((r) => String(r.id) === chosen[account.id]);
        if (change === 'link' && !resident) return;
        setConfirming(
            change === 'link'
                ? {
                      title: 'Link account',
                      description: `Link ${who} to ${resident?.name}? They will open their courses on the platform as this account, and its enrollments become theirs.`,
                      confirmLabel: 'Link',
                      run: () => void saveAccount(account, change, resident?.id)
                  }
                : change === 'mark'
                  ? {
                        title: 'Not a resident',
                        description: `Mark ${who} as not a resident's account, such as a vendor's test student or a staff member? UnlockEd stops counting it as unmatched on this platform for every facility, and leaves it as it is on the platform.`,
                        confirmLabel: 'Not a resident',
                        run: () => void saveAccount(account, change)
                    }
                  : {
                        title: 'Undo not a resident',
                        description: `Count ${who} as unmatched again? Until it's linked or marked again, it holds back activating course restrictions and withdrawing its courses.`,
                        confirmLabel: 'Undo',
                        run: () => void saveAccount(account, change)
                    }
        );
    }
    async function saveAccount(
        account: UnmatchedAccount,
        change: 'link' | 'mark' | 'unmark',
        user?: number
    ) {
        setBusy(true);
        const path = scoped(
            `/accounts/${encodeURIComponent(account.id)}/${change === 'link' ? 'link' : 'not-resident'}`
        );
        try {
            const response =
                change === 'link'
                    ? await API.put<object, { user_id: number }>(
                          path,
                          { user_id: user ?? 0 },
                          CANVAS_REQUEST_TIMEOUT_MS
                      )
                    : change === 'mark'
                      ? await API.put<object, object>(path, {})
                      : await API.delete<object>(path);
            if (!response.success) {
                toast.error(
                    requestMessage(response, 'Could not save the account.')
                );
                return;
            }
            if (change === 'link') {
                void access.mutate();
                onLinked?.();
            }
            toast.success(
                change === 'link'
                    ? 'Account linked.'
                    : change === 'mark'
                      ? 'Marked as not a resident.'
                      : 'Mark removed. The account counts as unmatched again.'
            );
        } finally {
            setBusy(false);
        }
        await reviewEnforcement(true);
    }
    function operation(
        path: string,
        confirmation?: Omit<Confirmation, 'run'>,
        done = 'Request queued. Refresh status to see the verified LMS result.'
    ) {
        const run = () => void queue(path, done);
        if (confirmation) setConfirming({ ...confirmation, run });
        else run();
    }
    async function queue(path: string, done: string) {
        setBusy(true);
        try {
            const response = await API.post<object, object>(scoped(path), {});
            if (response.success) {
                toast.success(done);
                await refreshState();
            } else
                toast.error(
                    requestMessage(response, 'Could not queue the request.')
                );
        } finally {
            setBusy(false);
        }
    }
    const decisionFor = (id: string) =>
        state?.policies?.find((p) => p.course_id === id)?.decision ??
        'not_reviewed';
    const courseName = (id: string) =>
        courses?.find((c) => c.id === id)?.name ??
        (courses
            ? 'A course the platform no longer lists'
            : 'Loading course name…');
    return (
        <section className="rounded-lg border border-border bg-card p-5 space-y-4">
            <div>
                <h2 className="font-semibold">{wording.heading}</h2>
                <p className="text-sm text-muted-foreground">{wording.help}</p>
            </div>
            {canChooseFacility && (
                <label className="flex flex-col gap-1 text-sm max-w-sm">
                    Facility
                    <Select
                        value={facility ? String(facility) : ''}
                        disabled={busy}
                        onValueChange={(v) => setFacility(Number(v))}
                    >
                        <SelectTrigger aria-label="Facility">
                            <SelectValue placeholder="Select a facility" />
                        </SelectTrigger>
                        <SelectContent>
                            {facilities.map((f) => (
                                <SelectItem key={f.id} value={String(f.id)}>
                                    {f.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </label>
            )}
            {!canChooseFacility && !facilityId && (
                <p className="text-sm">
                    <span className="font-medium">Facility:</span>{' '}
                    {user?.facility?.name ?? 'Assigned facility unavailable'}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                <Button
                    variant="brand"
                    disabled={busy || courseList.isValidating}
                    onClick={() => void reload()}
                >
                    {busy || courseList.isValidating
                        ? 'Working…'
                        : wording.retrieve}
                </Button>
                <Button
                    variant="outline"
                    disabled={busy || !facility}
                    onClick={() => {
                        setBusy(true);
                        void refreshState().finally(() => setBusy(false));
                    }}
                >
                    Refresh status
                </Button>
            </div>
            <div role="status" aria-live="polite">
                {courseList.error && (
                    <p className="text-sm text-destructive">
                        {courseList.error.message}
                    </p>
                )}
                {access.error && (
                    <p className="text-sm text-destructive">
                        Unable to load course approval status.
                    </p>
                )}
            </div>
            {courses &&
                (courses.length ? (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b">
                                    <th className="p-2">{wording.column}</th>
                                    <th className="p-2">Facility approval</th>
                                    {canEdit && (
                                        <th className="p-2">Actions</th>
                                    )}
                                </tr>
                            </thead>
                            <tbody>
                                {courses.map((course) => (
                                    <tr key={course.id} className="border-b">
                                        <td className="p-2">{course.name}</td>
                                        <td className="p-2">
                                            {!facility
                                                ? 'Select a facility'
                                                : decisionFor(course.id) ===
                                                    'approved'
                                                  ? 'Approved'
                                                  : decisionFor(course.id) ===
                                                      'withdrawn'
                                                    ? 'Withdrawn'
                                                    : 'Not reviewed'}
                                        </td>
                                        {canEdit && (
                                            <td className="p-2">
                                                <div className="flex gap-2">
                                                    <Button
                                                        size="sm"
                                                        variant="brand"
                                                        disabled={
                                                            busy ||
                                                            !facility ||
                                                            !state ||
                                                            decisionFor(
                                                                course.id
                                                            ) === 'approved'
                                                        }
                                                        onClick={() =>
                                                            void decide(
                                                                course,
                                                                'approved'
                                                            )
                                                        }
                                                    >
                                                        Approve
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="warning"
                                                        disabled={
                                                            busy ||
                                                            !facility ||
                                                            !state ||
                                                            decisionFor(
                                                                course.id
                                                            ) === 'withdrawn'
                                                        }
                                                        onClick={() =>
                                                            void decide(
                                                                course,
                                                                'withdrawn'
                                                            )
                                                        }
                                                    >
                                                        Withdraw
                                                    </Button>
                                                </div>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p className="text-sm">{wording.empty}</p>
                ))}
            {facility > 0 && state && (
                <div className="rounded-md border p-3 space-y-2">
                    <h3 className="font-medium">
                        {state.enabled
                            ? 'Course restrictions are active'
                            : 'Course restrictions are not active'}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        Choose approved courses and link residents to their LMS
                        accounts before activating course restrictions.
                        Withdrawing course approval requests suspension of
                        linked residents’ enrollments; check the status below
                        for LMS confirmation. Learning records are retained, and
                        used licenses are not automatically released.
                    </p>
                    <Button
                        variant="brand"
                        disabled={busy}
                        onClick={() => void reviewEnforcement()}
                    >
                        Review resident account links
                    </Button>
                    {review && (
                        <div className="space-y-2 text-sm">
                            <p>
                                {!state.enabled &&
                                    `${review.affected} linked enrollment records would be suspended. `}
                                {review.unresolved} enrollment records cannot
                                yet be matched to an UnlockEd resident. One
                                resident may have records in several courses.
                            </p>
                            {review.unresolved_elsewhere > 0 && (
                                <p>
                                    {review.unresolved_elsewhere} more records
                                    cannot be matched either, but may belong to
                                    another facility that approves the course.
                                    They don&apos;t stop you activating course
                                    restrictions here.
                                </p>
                            )}
                            <ul>
                                {review.courses.map((c) => (
                                    <li key={c.id}>
                                        {c.name}:{' '}
                                        {c.decision === 'approved'
                                            ? 'Approved'
                                            : 'Not approved'}
                                        ; {c.affected} linked records affected;{' '}
                                        {c.unresolved} records need resident
                                        account links
                                        {c.unresolved_elsewhere > 0 &&
                                            `; ${c.unresolved_elsewhere} may belong to another facility`}
                                    </li>
                                ))}
                            </ul>
                            {review.accounts.length > 0 && (
                                <UnmatchedAccounts
                                    review={review}
                                    facility={facility}
                                    busy={busy}
                                    canEdit={canEdit}
                                    chosen={chosen}
                                    choose={(account, user) =>
                                        setChosen({
                                            ...chosen,
                                            [account]: user
                                        })
                                    }
                                    change={accountChange}
                                />
                            )}
                            {review.unresolved > 0 && (
                                <p className="font-medium">
                                    {state.enabled
                                        ? 'Unmatched accounts hold back withdrawing their courses.'
                                        : review.can_link
                                          ? 'Link resident accounts before activating course restrictions.'
                                          : 'Mark the accounts that aren’t a resident’s, and have each resident sign in to the platform once, before activating course restrictions.'}
                                </p>
                            )}
                            {!state.enabled && canEdit && (
                                <Button
                                    variant="brand"
                                    disabled={busy || review.unresolved > 0}
                                    onClick={confirmEnable}
                                >
                                    Confirm and activate course restrictions
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            )}
            {!!state?.operations?.length && (
                <div className="space-y-2">
                    <h3 className="font-medium">Enrollment operations</h3>
                    {state.operations.map((o) => (
                        <div
                            key={o.id}
                            className="rounded-md border p-3 text-sm space-y-1"
                        >
                            <p>
                                {courseName(o.course_id)} —{' '}
                                {o.action === 'suspend'
                                    ? 'Suspend'
                                    : o.action === 'move_role'
                                      ? 'Move to resident role'
                                      : 'Resume'}
                                :{' '}
                                <strong>
                                    {o.status === 'confirmed'
                                        ? 'Confirmed'
                                        : o.status === 'running' ||
                                            o.status === 'pending'
                                          ? 'Pending'
                                          : o.status === 'cancelled'
                                            ? 'Cancelled'
                                            : 'Failed — retry required'}
                                </strong>
                            </p>
                            <p>{o.message || 'Waiting for LMS verification'}</p>
                            {canEdit && o.status === 'failed' && (
                                <Button
                                    size="sm"
                                    variant="brand"
                                    disabled={busy}
                                    onClick={() =>
                                        operation(`/operations/${o.id}/retry`)
                                    }
                                >
                                    Retry
                                </Button>
                            )}
                            {canEdit &&
                                o.status === 'failed' &&
                                o.user_id !== 0 && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="ml-2"
                                        disabled={busy}
                                        onClick={() =>
                                            operation(
                                                `/operations/${o.id}/dismiss`,
                                                {
                                                    title: 'Dismiss operation',
                                                    description:
                                                        o.action === 'move_role'
                                                            ? "Dismiss this failed move? The resident's access to this course ends and their enrollment in it is closed. They can open their other courses once it's closed."
                                                            : 'Dismiss this failed operation? UnlockEd stops trying it and leaves the platform as it is, so check the platform if this still needs changing.',
                                                    confirmLabel: 'Dismiss'
                                                },
                                                'Operation dismissed.'
                                            )
                                        }
                                    >
                                        Dismiss
                                    </Button>
                                )}
                        </div>
                    ))}
                </div>
            )}
            {!!state?.assignments?.length && (
                <div className="space-y-2">
                    <h3 className="font-medium">Resident course access</h3>
                    {state.assignments.map((a) => (
                        <div
                            key={a.id}
                            className="rounded-md border p-3 text-sm flex items-center justify-between gap-3"
                        >
                            <div>
                                <p>
                                    {a.resident_name} —{' '}
                                    {courseName(a.course_id)}
                                </p>
                                <p>
                                    Requested:{' '}
                                    {a.desired === 'active'
                                        ? 'Active'
                                        : 'Suspended'}
                                    {a.observed === 'awaiting_sign_in'
                                        ? '; waiting for the resident to open it for the first time, which creates their account'
                                        : `; last verified in LMS: ${a.observed}`}
                                </p>
                                {a.desired === 'inactive' &&
                                    a.observed === 'inactive' &&
                                    decisionFor(a.course_id) !== 'approved' && (
                                        <p className="text-muted-foreground">
                                            Approve this course to resume.
                                        </p>
                                    )}
                            </div>
                            {canEdit &&
                                a.desired === 'inactive' &&
                                a.observed === 'inactive' && (
                                    <Button
                                        size="sm"
                                        variant="brand"
                                        disabled={
                                            busy ||
                                            decisionFor(a.course_id) !==
                                                'approved'
                                        }
                                        onClick={() =>
                                            operation(
                                                `/courses/${encodeURIComponent(a.course_id)}/resume/${a.user_id}`,
                                                {
                                                    title: 'Resume enrollment',
                                                    description: `Resume ${a.resident_name} in ${courseName(a.course_id)}?`,
                                                    confirmLabel: 'Resume'
                                                }
                                            )
                                        }
                                    >
                                        Resume enrollment
                                    </Button>
                                )}
                        </div>
                    ))}
                </div>
            )}
            <ConfirmDialog
                open={!!confirming}
                onOpenChange={(open) => {
                    if (!open) setConfirming(undefined);
                }}
                title={confirming?.title ?? ''}
                description={confirming?.description ?? ''}
                confirmLabel={confirming?.confirmLabel}
                onConfirm={() => {
                    confirming?.run();
                    setConfirming(undefined);
                }}
            />
        </section>
    );
}

// UnmatchedAccounts lists the review's platform accounts with no single
// resident link, to link one to a resident or mark it as not a resident's.
function UnmatchedAccounts({
    review,
    facility,
    busy,
    canEdit,
    chosen,
    choose,
    change
}: {
    review: Review;
    facility: number;
    busy: boolean;
    canEdit: boolean;
    chosen: Record<string, string>;
    choose: (account: string, user: string) => void;
    change: (
        account: UnmatchedAccount,
        change: 'link' | 'mark' | 'unmark'
    ) => void;
}) {
    return (
        <div className="space-y-2">
            <h4 className="font-medium">Unmatched platform accounts</h4>
            <p className="text-muted-foreground">
                These student accounts on the platform aren&apos;t linked to one
                UnlockEd resident. Link each to its resident, or mark it as not
                a resident, such as a vendor&apos;s test student.
                {!review.can_link &&
                    ' This platform links a resident’s account when they first sign in to it, so accounts can’t be linked here.'}
            </p>
            {review.accounts.map((a) => {
                // A shared account is linked to one of its own residents.
                const options = a.residents.length
                    ? a.residents
                          .filter((r) => r.facility_id === facility)
                          .map((r) => ({
                              id: r.id,
                              label: r.name ?? `Resident ${r.id}`
                          }))
                    : review.link_residents.map((r) => ({
                          id: r.id,
                          label: `${r.name} (${r.username})`
                      }));
                return (
                    <div key={a.id} className="rounded-md border p-3 space-y-2">
                        <p>
                            <span className="font-medium">
                                {a.name ?? 'Name not given by the platform'}
                            </span>{' '}
                            — platform account {a.id}; {a.courses.join(', ')}
                        </p>
                        {a.residents.length > 1 && (
                            <p>
                                Linked to more than one resident:{' '}
                                {a.residents
                                    .map(
                                        (r) =>
                                            r.name ??
                                            (r.facility_id === facility
                                                ? `Resident ${r.id}`
                                                : 'a resident at another facility')
                                    )
                                    .join(', ')}
                                .{' '}
                                {options.length
                                    ? 'Choose the one it belongs to.'
                                    : 'None of them are at this facility, so it’s linked from one of theirs.'}
                            </p>
                        )}
                        {a.not_resident ? (
                            <div className="flex items-center gap-2">
                                <span>Marked as not a resident.</span>
                                {canEdit && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => change(a, 'unmark')}
                                    >
                                        Undo
                                    </Button>
                                )}
                            </div>
                        ) : canEdit ? (
                            <div className="flex flex-wrap items-center gap-2">
                                {review.can_link && options.length > 0 && (
                                    <>
                                        <Select
                                            value={chosen[a.id] ?? ''}
                                            disabled={busy}
                                            onValueChange={(v) =>
                                                choose(a.id, v)
                                            }
                                        >
                                            <SelectTrigger
                                                className="w-64"
                                                aria-label={`Resident for platform account ${a.id}`}
                                            >
                                                <SelectValue placeholder="Choose a resident" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {options.map((r) => (
                                                    <SelectItem
                                                        key={r.id}
                                                        value={String(r.id)}
                                                    >
                                                        {r.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <Button
                                            size="sm"
                                            variant="brand"
                                            disabled={busy || !chosen[a.id]}
                                            onClick={() => change(a, 'link')}
                                        >
                                            Link
                                        </Button>
                                    </>
                                )}
                                {a.residents.length === 0 && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => change(a, 'mark')}
                                    >
                                        Not a resident
                                    </Button>
                                )}
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}
