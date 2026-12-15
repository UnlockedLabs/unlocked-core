import { useEffect, useRef, useState } from 'react';
import API from '@/api/api';
import { loadAllFacilities } from '@/lms/providers/facilities';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import { canSwitchFacility, useAuth } from '@/auth/useAuth';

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
    listed,
    onApprovalChange,
    refreshSignal = 0,
    wording = courseWording
}: {
    providerId: number;
    facilityId?: number;
    // The platform's courses as the page already read them, so they aren't
    // read again here.
    listed?: Course[];
    // Changes when the page enrolls a resident or ends access, so the
    // residents' course access shown here is read again.
    refreshSignal?: number;
    wording?: CatalogWording;
    onApprovalChange?: (change: {
        providerId: number;
        facilityId: number;
        courseId: string;
        decision: string;
    }) => void;
}) {
    const { user } = useAuth();
    const [courses, setCourses] = useState<Course[]>();
    const [facilities, setFacilities] = useState<
        { id: number; name: string }[]
    >([]);
    const [facility, setFacility] = useState(
        facilityId ?? user?.facility_id ?? 0
    );
    const [state, setState] = useState<AccessState>();
    const [review, setReview] = useState<Review>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const canChooseFacility =
        !facilityId && user ? canSwitchFacility(user) : false;
    const root = `platform-provider/providers/${providerId}`;
    const scopeKey = `${providerId}/${facility}`;
    const currentScope = useRef(scopeKey);
    currentScope.current = scopeKey;
    useEffect(() => {
        currentScope.current = scopeKey;
        return () => {
            currentScope.current = '';
        };
    }, [scopeKey]);
    const scoped = (path: string) => `${root}${path}?facility_id=${facility}`;

    // Reads of the approval status are numbered, so an older read that
    // answers late doesn't replace a newer one. Its error is kept apart from
    // the course list's, so a good status read doesn't hide why the list
    // is missing.
    const accessRead = useRef(0);
    const [accessError, setAccessError] = useState('');
    async function refreshState() {
        if (!facility) return;
        const read = ++accessRead.current;
        const response = await API.get<AccessState>(scoped('/access'));
        if (currentScope.current !== scopeKey || read !== accessRead.current)
            return;
        if (response.success && response.type === 'one') {
            setState(response.data);
            setAccessError('');
        } else
            setAccessError(
                response.message || 'Unable to load course approval status.'
            );
    }
    useEffect(() => {
        setCourses(undefined);
    }, [providerId]);
    useEffect(() => {
        if (canChooseFacility) {
            void loadAllFacilities().then((all) => {
                if (all) setFacilities(all);
            });
        }
    }, [canChooseFacility]);
    useEffect(() => {
        setState(undefined);
        setReview(undefined);
        setError('');
        setAccessError('');
        setNotice('');
        if (facility) void load();
        // Scope changes discard the previous facility's review and controls.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [providerId, facility]);

    useEffect(() => {
        if (refreshSignal) void refreshState();
        // Only a new signal reads again; scope changes reload above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshSignal]);

    useEffect(() => {
        if (listed) setCourses(listed);
    }, [listed]);
    async function load() {
        setBusy(true);
        setError('');
        setCourses(listed);
        try {
            if (listed) {
                await refreshState();
                return;
            }
            // With a facility, the list is what that facility can approve
            // (for Essential Education, its school's products).
            const response = await API.post<{ courses: Course[] }, object>(
                facility ? scoped('/courses') : `${root}/courses`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (currentScope.current !== scopeKey) return;
            if (response.success && response.type === 'one')
                setCourses(response.data.courses);
            else
                setError(
                    response.message || "Unable to read the platform's courses."
                );
            await refreshState();
        } finally {
            setBusy(false);
        }
    }
    async function decide(course: Course, decision: string) {
        if (!facility) return;
        if (
            decision === 'withdrawn' &&
            !window.confirm(
                `Withdraw approval for “${course.name}” at this facility? New access will be blocked and suspension of mapped residents’ LMS enrollments will be queued. Learning records will be retained.`
            )
        )
            return;
        setBusy(true);
        setError('');
        setNotice('');
        setReview(undefined);
        try {
            const response = await API.patch<object, { decision: string }>(
                scoped(`/courses/${encodeURIComponent(course.id)}/approval`),
                { decision },
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (currentScope.current !== scopeKey) return;
            if (response.success) {
                setNotice(
                    decision === 'withdrawn'
                        ? 'Approval withdrawn. Check suspension status below; LMS suspension is not confirmed until the operation succeeds.'
                        : 'Course approved. Previously suspended enrollments have not been resumed.'
                );
                onApprovalChange?.({
                    providerId,
                    facilityId: facility,
                    courseId: course.id,
                    decision
                });
                await refreshState();
            } else
                setError(response.message || 'Could not save course approval.');
        } finally {
            setBusy(false);
        }
    }
    async function reviewEnforcement() {
        setBusy(true);
        setError('');
        setReview(undefined);
        try {
            const response = await API.post<Review, object>(
                scoped('/access/review'),
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success && response.type === 'one')
                setReview(response.data);
            else
                setError(
                    response.message ||
                        'The enrollment review could not be completed.'
                );
        } finally {
            setBusy(false);
        }
    }
    async function enable() {
        if (
            !review ||
            review.unresolved ||
            !window.confirm(
                `Activate course restrictions for this facility? ${review.affected} enrollments in courses that are not approved will be queued for suspension. Existing suspended enrollments will stay suspended.`
            )
        )
            return;
        setBusy(true);
        setError('');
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
            if (response.success) {
                setNotice(
                    'Course restrictions activated. Review the suspension operations below.'
                );
                setReview(undefined);
                await refreshState();
            } else {
                setError(
                    response.message ||
                        'Could not activate course restrictions.'
                );
                setReview(undefined);
            }
        } finally {
            setBusy(false);
        }
    }
    async function operation(
        path: string,
        confirmation?: string,
        done = 'Request queued. Refresh status to see the verified LMS result.'
    ) {
        if (confirmation && !window.confirm(confirmation)) return;
        setBusy(true);
        setError('');
        try {
            const response = await API.post<object, object>(scoped(path), {});
            if (response.success) {
                setNotice(done);
                await refreshState();
            } else setError(response.message || 'Could not queue the request.');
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
                    <select
                        className="rounded-md border border-border bg-background p-2"
                        value={facility}
                        disabled={busy}
                        onChange={(e) => setFacility(Number(e.target.value))}
                    >
                        <option value={0}>Select a facility</option>
                        {facilities.map((f) => (
                            <option key={f.id} value={f.id}>
                                {f.name}
                            </option>
                        ))}
                    </select>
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
                    disabled={busy}
                    onClick={() => void load()}
                >
                    {busy ? 'Working…' : wording.retrieve}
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
                {error && <p className="text-sm text-destructive">{error}</p>}
                {accessError && (
                    <p className="text-sm text-destructive">{accessError}</p>
                )}
                {notice && <p className="text-sm">{notice}</p>}
            </div>
            {courses &&
                (courses.length ? (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b">
                                    <th className="p-2">{wording.column}</th>
                                    <th className="p-2">Facility approval</th>
                                    <th className="p-2">Actions</th>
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
                    {!state.enabled && (
                        <Button
                            variant="brand"
                            disabled={busy}
                            onClick={() => void reviewEnforcement()}
                        >
                            Review resident account links
                        </Button>
                    )}
                    {review && (
                        <div className="space-y-2 text-sm">
                            <p>
                                {review.affected} linked enrollment records
                                would be suspended. {review.unresolved}{' '}
                                enrollment records cannot yet be matched to an
                                UnlockEd resident. One resident may have records
                                in several courses.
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
                            {review.unresolved > 0 && (
                                <p className="font-medium">
                                    Link resident accounts before activating
                                    course restrictions.
                                </p>
                            )}
                            <Button
                                variant="brand"
                                disabled={busy || review.unresolved > 0}
                                onClick={() => void enable()}
                            >
                                Confirm and activate course restrictions
                            </Button>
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
                            {o.status === 'failed' && (
                                <Button
                                    size="sm"
                                    variant="brand"
                                    disabled={busy}
                                    onClick={() =>
                                        void operation(
                                            `/operations/${o.id}/retry`
                                        )
                                    }
                                >
                                    Retry
                                </Button>
                            )}
                            {o.status === 'failed' &&
                                o.user_id !== 0 &&
                                o.action !== 'move_role' && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="ml-2"
                                        disabled={busy}
                                        onClick={() =>
                                            void operation(
                                                `/operations/${o.id}/dismiss`,
                                                'Dismiss this failed operation? UnlockEd stops trying it and leaves the platform as it is, so check the platform if this still needs changing.',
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
                            {a.desired === 'inactive' &&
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
                                            void operation(
                                                `/courses/${encodeURIComponent(a.course_id)}/resume/${a.user_id}`,
                                                `Resume ${a.resident_name} in ${courseName(a.course_id)}?`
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
        </section>
    );
}
