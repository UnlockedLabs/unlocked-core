import { useEffect, useRef, useState } from 'react';
import API from '@/api/api';
import { loadAllFacilities } from '@/lms/providers/facilities';
import { useAuth, canSwitchFacility } from '@/auth/useAuth';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import LMSConnectorCourses from '@/components/LMSConnectorCourses';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { profileFor } from '@/lms/providers';
import type { ProviderPlatformType } from '@/types';
interface Platform {
    provider_id: number;
    name: string;
    type: ProviderPlatformType;
    quantity: number;
    used: number;
    available: number;
    policy: string;
    enrollment_paused?: boolean;
    // Why no resident can be enrolled, such as an agreement outside its term.
    enrollment_blocked?: string;
}
interface Resident {
    id: number;
    name_first: string;
    name_last: string;
    username: string;
}
interface Request {
    id: number;
    provider_id: number;
    user_id: number;
    course_id: string;
    status: string;
    message: string;
}
interface Institution {
    platforms: Platform[];
    residents: Resident[];
    requests: Request[];
    seats: {
        user_id: number;
        provider_id: number;
        status: string;
        end_error: string;
        end_retry_at: string | null;
    }[];
    enrollments?: { provider_id: number; user_id: number; course_id: string }[];
}
interface Course {
    id: string;
    name: string;
}
export default function LMSInstitution() {
    const { user } = useAuth();
    const [facility, setFacility] = useState(user?.facility_id ?? 0),
        [facilities, setFacilities] = useState<{ id: number; name: string }[]>(
            []
        );
    const [data, setData] = useState<Institution>(),
        [provider, setProvider] = useState(0),
        [resident, setResident] = useState(0),
        [course, setCourse] = useState(''),
        [courses, setCourses] = useState<Course[]>([]),
        [approved, setApproved] = useState<string[]>([]),
        [loadingCourses, setLoadingCourses] = useState(false),
        [coursesLoaded, setCoursesLoaded] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(''),
        [notice, setNotice] = useState('');
    const courseRequest = useRef(0);
    useEffect(
        () => () => {
            courseRequest.current++;
        },
        []
    );
    // A failed read's retry, shown beside its error; and whether the course
    // list failed, so course names don't wait for it forever.
    const [retryLoad, setRetryLoad] = useState<(() => void) | null>(null);
    const [coursesFailed, setCoursesFailed] = useState(false);
    const scope = `${facility}/${provider}`;
    const current = useRef(scope);
    current.current = scope;
    // The course manager reads the platform when open, so it closes when
    // the facility or platform changes rather than loading out of sight.
    const [coursesOpen, setCoursesOpen] = useState(false);
    useEffect(() => setCoursesOpen(false), [scope]);
    async function refresh() {
        const expectedFacility = facility;
        const r = await API.get<Institution>(
            `platform-provider/institution?facility_id=${facility}`
        );
        if (Number(current.current.split('/')[0]) !== expectedFacility) return;
        if (r.success && r.type === 'one') {
            setData(r.data);
            setRetryLoad(null);
        } else {
            setError(r.message || "Unable to load this facility's platforms.");
            setRetryLoad(() => () => {
                setError('');
                void refresh();
            });
        }
    }
    // The facility list's state: loading, failed (with a retry) or loaded.
    const [facilitiesState, setFacilitiesState] = useState<
        'loading' | 'failed' | 'loaded'
    >('loading');
    function loadFacilities() {
        setFacilitiesState('loading');
        void loadAllFacilities().then((all) => {
            if (all) {
                setFacilities(all);
                setFacilitiesState('loaded');
            } else setFacilitiesState('failed');
        });
    }
    useEffect(() => {
        if (user && canSwitchFacility(user)) loadFacilities();
    }, [user]);
    useEffect(() => {
        courseRequest.current++;
        setLoadingCourses(false);
        setCoursesLoaded(false);
        setApproved([]);
        setData(undefined);
        setProvider(0);
        setResident(0);
        setCourse('');
        setCourses([]);
        setError('');
        setNotice('');
        if (facility) void refresh();
        // Only a facility change reloads; refresh reads the new facility.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [facility]);
    async function loadCourses(nextProvider: number) {
        const request = ++courseRequest.current;
        const expected = `${facility}/${nextProvider}`;
        setProvider(nextProvider);
        setCourses([]);
        setCourse('');
        setApproved([]);
        setCoursesLoaded(false);
        setError('');
        setRetryLoad(null);
        setCoursesFailed(false);
        setNotice('');
        setLoadingCourses(!!nextProvider);
        if (!nextProvider) return;
        try {
            const [r, a] = await Promise.all([
                // Read as the facility approves them, so a platform with
                // schools lists the facility's school's courses.
                API.post<{ courses: Course[] }, object>(
                    `platform-provider/providers/${nextProvider}/courses?facility_id=${facility}`,
                    {},
                    undefined,
                    CANVAS_REQUEST_TIMEOUT_MS
                ),
                API.get<{
                    policies: { course_id: string; decision: string }[];
                }>(
                    `platform-provider/providers/${nextProvider}/access?facility_id=${facility}`
                )
            ]);
            if (
                request !== courseRequest.current ||
                current.current !== expected
            )
                return;
            if (
                r.success &&
                r.type === 'one' &&
                a.success &&
                a.type === 'one'
            ) {
                setCourses(r.data.courses);
                setCoursesLoaded(true);
                const approvedIds = (a.data.policies || [])
                    .filter((p) => p.decision === 'approved')
                    .map((p) => p.course_id);
                setApproved(approvedIds);
                setCoursesFailed(false);
            } else {
                setError(
                    (!r.success && r.message) ||
                        (!a.success && a.message) ||
                        'Unable to retrieve approved courses.'
                );
                setCoursesFailed(true);
                setRetryLoad(() => () => void loadCourses(nextProvider));
            }
        } finally {
            if (
                request === courseRequest.current &&
                current.current === expected
            )
                setLoadingCourses(false);
        }
    }
    async function enroll() {
        const expected = scope;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const body = { user_id: resident, course_id: course };
            const r = await API.post<Request, typeof body>(
                `platform-provider/providers/${provider}/enroll?facility_id=${facility}`,
                body,
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (current.current !== expected) return;
            if (r.success)
                setNotice(
                    r.type === 'one' && r.data.message
                        ? r.data.message
                        : 'Enrollment verified in the LMS.'
                );
            else
                setError(
                    r.message ||
                        'Enrollment was not confirmed. Review the request status before retrying.'
                );
            await refresh();
            setAccessChanged((n) => n + 1);
        } finally {
            setBusy(false);
        }
    }
    async function endAccess(userId: number) {
        if (
            !window.confirm(
                'End this resident’s access to this platform? LMS enrollments will be suspended. A reusable seat returns only after suspension is verified; a non-reusable or unverified seat remains counted.'
            )
        )
            return;
        const expected = scope;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const r = await API.post<{ status: string }, object>(
                `platform-provider/providers/${provider}/residents/${userId}/end-access?facility_id=${facility}`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (current.current !== expected) return;
            if (r.success && r.type === 'one')
                setNotice(
                    r.data.status === 'released'
                        ? 'LMS access ended; reusable seat returned.'
                        : 'LMS access ended; the seat remains counted because its license policy does not permit automatic reuse.'
                );
            else
                setError(
                    r.message ||
                        'LMS suspension was not confirmed. The seat remains held; retry after reviewing the account link.'
                );
            await refresh();
            setAccessChanged((n) => n + 1);
        } finally {
            setBusy(false);
        }
    }
    // Counts enrollments and ended access, so the course manager reads
    // residents' course access again.
    const [accessChanged, setAccessChanged] = useState(0);
    const platform = data?.platforms.find((p) => p.provider_id === provider);
    const alreadyEnrolled =
        resident > 0 &&
        !!course &&
        (data?.enrollments ?? []).some(
            (e) =>
                e.provider_id === provider &&
                e.user_id === resident &&
                e.course_id === course
        );
    // A resident with a seat on this platform that hasn't been released
    // enrolls on it; anyone else needs one of the seats remaining, as the
    // service checks.
    const needsNewSeat =
        resident > 0 &&
        !(data?.seats ?? []).some(
            (s) =>
                s.provider_id === provider &&
                s.user_id === resident &&
                s.status !== 'released'
        );
    // The service refuses to enroll a resident whose access is still ending.
    const seatClosing =
        resident > 0 &&
        (data?.seats ?? []).some(
            (s) =>
                s.provider_id === provider &&
                s.user_id === resident &&
                s.status === 'ending'
        );
    // Seats that still give access: ended seats (released, or used up under a
    // one-resident-per-seat agreement) aren't listed.
    const currentSeats = (data?.seats ?? []).filter(
        (s) =>
            s.provider_id === provider &&
            s.status !== 'released' &&
            s.status !== 'consumed'
    );
    const providerRequests = (data?.requests ?? []).filter(
        (r) => r.provider_id === provider
    );
    const residentName = (id: number) => {
        const r = data?.residents.find((x) => x.id === id);
        return r
            ? `${r.name_first} ${r.name_last} (${r.username})`
            : 'A resident no longer at this facility';
    };
    const input =
        'w-full min-w-0 max-w-full rounded-md border bg-background p-2';
    return (
        <div className="p-6 space-y-6 max-w-7xl mx-auto">
            <PageHeader
                title="Resident Enrollment"
                subtitle="Give an existing resident access to approved courses."
            />
            {user && canSwitchFacility(user) ? (
                <label className="grid gap-1 max-w-sm">
                    Facility
                    <select
                        className={input}
                        value={facility}
                        disabled={busy}
                        onChange={(e) => setFacility(Number(e.target.value))}
                    >
                        <option value={0}>
                            {facilitiesState === 'loading'
                                ? 'Loading facilities…'
                                : 'Select facility'}
                        </option>
                        {facilities.map((f) => (
                            <option key={f.id} value={f.id}>
                                {f.name}
                            </option>
                        ))}
                    </select>
                    {facilitiesState === 'failed' && (
                        <span className="flex items-center gap-2 text-sm text-destructive">
                            Unable to load facilities.
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={loadFacilities}
                            >
                                Retry
                            </Button>
                        </span>
                    )}
                </label>
            ) : (
                <p>Facility: {user?.facility?.name ?? 'Assigned facility'}</p>
            )}
            {data && (
                <section className="rounded-lg border bg-card p-5 space-y-4">
                    <h2 className="font-semibold">1. Choose a platform</h2>
                    {!data.platforms.length ? (
                        <p>
                            No enabled platform has seats at this facility.
                            Seats are assigned in Platform Setup.
                        </p>
                    ) : (
                        <label className="grid gap-1 max-w-lg">
                            Platform
                            <select
                                className={input}
                                value={provider}
                                disabled={busy}
                                onChange={(e) => {
                                    void loadCourses(Number(e.target.value));
                                }}
                            >
                                <option value={0}>Select platform</option>
                                {data.platforms.map((p) => (
                                    <option
                                        key={p.provider_id}
                                        value={p.provider_id}
                                    >
                                        {p.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    {platform && (
                        <>
                            <p>
                                {platform.quantity} seats assigned ·{' '}
                                {platform.used} used · {platform.available}{' '}
                                remaining ·{' '}
                                {platform.policy === 'unverified'
                                    ? 'Seat reuse not confirmed'
                                    : platform.policy === 'non_reusable'
                                      ? 'One resident per seat'
                                      : 'Seats can be reassigned during the license term'}
                            </p>
                            {platform.enrollment_paused && (
                                <div
                                    role="status"
                                    className="rounded-md border p-3"
                                >
                                    <strong>New enrollment is paused</strong>
                                    <p>
                                        The platform’s resident restrictions
                                        need attention. Contact your platform
                                        administrator. New course launches are
                                        also paused.
                                    </p>
                                </div>
                            )}
                            {loadingCourses && (
                                <p role="status">Loading approved courses…</p>
                            )}
                            {coursesLoaded &&
                                !courses.some((c) =>
                                    approved.includes(c.id)
                                ) && (
                                    <p>
                                        No approved courses are available for
                                        this platform.
                                    </p>
                                )}
                            <div className="grid sm:grid-cols-2 gap-3">
                                <label className="grid gap-1">
                                    2. Choose a resident
                                    <select
                                        className={input}
                                        value={resident}
                                        disabled={busy}
                                        onChange={(e) =>
                                            setResident(Number(e.target.value))
                                        }
                                    >
                                        <option value={0}>
                                            Select resident
                                        </option>
                                        {data.residents.map((r) => (
                                            <option key={r.id} value={r.id}>
                                                {r.name_first} {r.name_last} (
                                                {r.username})
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="grid gap-1">
                                    3. Choose an approved course
                                    <select
                                        className={input}
                                        value={course}
                                        disabled={busy || loadingCourses}
                                        onChange={(e) =>
                                            setCourse(e.target.value)
                                        }
                                    >
                                        <option value="">
                                            {loadingCourses
                                                ? 'Loading approved courses…'
                                                : 'Select approved course'}
                                        </option>
                                        {courses
                                            .filter((c) =>
                                                approved.includes(c.id)
                                            )
                                            .map((c) => (
                                                <option key={c.id} value={c.id}>
                                                    {c.name}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                            </div>
                            {!data.residents.length && (
                                <p>
                                    No active residents exist at this facility.
                                    Add residents through UnlockEd’s resident
                                    management page first.
                                </p>
                            )}
                            <p className="text-sm text-muted-foreground">
                                Use a resident already registered in UnlockEd.
                                Their existing LMS account and seat are reused
                                when available.
                            </p>
                            {resident > 0 &&
                                data.seats.some(
                                    (s) =>
                                        s.provider_id === provider &&
                                        s.user_id === resident &&
                                        s.status === 'active'
                                ) && (
                                    <p>
                                        This resident already has a seat on this
                                        platform.
                                    </p>
                                )}
                            {alreadyEnrolled && (
                                <p>
                                    This resident is already enrolled in this
                                    course.
                                </p>
                            )}
                            {platform.enrollment_blocked ? (
                                <p className="text-sm">
                                    {platform.enrollment_blocked}
                                </p>
                            ) : (
                                platform.available === 0 && (
                                    <p className="text-sm">
                                        No seats remain for a new resident.
                                        Residents with an active seat may use it
                                        for additional approved courses.
                                    </p>
                                )
                            )}
                            {seatClosing && (
                                <p className="text-sm">
                                    This resident&apos;s access is still
                                    closing. Enroll them again once it has
                                    ended.
                                </p>
                            )}

                            <Button
                                variant="brand"
                                disabled={
                                    busy ||
                                    loadingCourses ||
                                    !approved.includes(course) ||
                                    !resident ||
                                    !course ||
                                    alreadyEnrolled ||
                                    !!platform.enrollment_paused ||
                                    !!platform.enrollment_blocked ||
                                    seatClosing ||
                                    (needsNewSeat && platform.available === 0)
                                }
                                onClick={() => void enroll()}
                            >
                                {busy ? 'Working…' : 'Enroll resident'}
                            </Button>
                        </>
                    )}
                </section>
            )}
            <div role="status">
                {error && (
                    <p className="flex flex-wrap items-center gap-2 text-destructive">
                        {error}
                        {retryLoad && (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={retryLoad}
                            >
                                Retry
                            </Button>
                        )}
                    </p>
                )}
                {notice && <p>{notice}</p>}
            </div>
            {provider > 0 && currentSeats.length > 0 && (
                <section className="rounded-lg border bg-card p-5 space-y-3">
                    <h2 className="font-semibold">Residents with access</h2>
                    {currentSeats.map((s) => (
                        <div
                            className="flex items-center justify-between gap-3"
                            key={s.user_id}
                        >
                            <span>
                                {residentName(s.user_id)} ·{' '}
                                {s.status === 'active'
                                    ? platform?.enrollment_paused
                                        ? 'Seat assigned · New course launches paused'
                                        : 'Seat assigned'
                                    : s.status === 'ending'
                                      ? 'Access ending — seat still assigned'
                                      : 'Seat being set up'}
                                {s.status === 'ending' && s.end_error && (
                                    <span className="block text-sm text-error">
                                        {s.end_error}
                                        {s.end_retry_at &&
                                            ` · Tries again at ${new Date(
                                                s.end_retry_at
                                            ).toLocaleTimeString([], {
                                                hour: 'numeric',
                                                minute: '2-digit'
                                            })}`}
                                    </span>
                                )}
                            </span>
                            <Button
                                variant="destructive"
                                disabled={busy}
                                onClick={() => void endAccess(s.user_id)}
                            >
                                {s.status === 'ending'
                                    ? 'Retry ending access'
                                    : 'End platform access'}
                            </Button>
                        </div>
                    ))}
                </section>
            )}
            {!!provider && (
                <details
                    key={scope}
                    className="rounded-lg border bg-card p-5"
                    open={coursesOpen}
                    onToggle={(e) => setCoursesOpen(e.currentTarget.open)}
                >
                    <summary className="font-semibold cursor-pointer">
                        Manage approved courses
                    </summary>
                    <div className="mt-4">
                        {coursesOpen && loadingCourses && (
                            <p>Loading courses…</p>
                        )}
                        {coursesOpen && !loadingCourses && (
                            <LMSConnectorCourses
                                key={scope}
                                providerId={provider}
                                facilityId={facility}
                                listed={coursesLoaded ? courses : undefined}
                                refreshSignal={accessChanged}
                                wording={
                                    platform
                                        ? profileFor(platform.type)
                                              .catalogWording
                                        : undefined
                                }
                                onApprovalChange={(change) => {
                                    if (
                                        current.current !==
                                        `${change.facilityId}/${change.providerId}`
                                    )
                                        return;
                                    const approves =
                                        change.decision === 'approved';
                                    setApproved((ids) =>
                                        approves
                                            ? [
                                                  ...ids.filter(
                                                      (id) =>
                                                          id !== change.courseId
                                                  ),
                                                  change.courseId
                                              ]
                                            : ids.filter(
                                                  (id) => id !== change.courseId
                                              )
                                    );
                                    if (!approves)
                                        setCourse((selected) =>
                                            selected === change.courseId
                                                ? ''
                                                : selected
                                        );
                                }}
                            />
                        )}
                    </div>
                </details>
            )}
            {providerRequests.length > 0 && (
                <details className="rounded-lg border bg-card p-5 space-y-3">
                    <summary className="font-semibold cursor-pointer">
                        Troubleshooting and enrollment history
                    </summary>
                    {providerRequests.map((r) => (
                        <p key={r.id}>
                            {residentName(r.user_id)} ·{' '}
                            {courses.find((c) => c.id === r.course_id)?.name ??
                                (coursesLoaded
                                    ? 'A course the platform no longer lists'
                                    : coursesFailed
                                      ? 'Course name unavailable'
                                      : 'Loading course name…')}{' '}
                            · {requestStatus(r.status)}:{' '}
                            {r.message ||
                                'Retry this resident and course to reconcile an interrupted request.'}
                        </p>
                    ))}
                </details>
            )}
        </div>
    );
}

function requestStatus(status: string) {
    switch (status) {
        case 'succeeded':
            return 'Enrolled';
        case 'failed':
            return 'Failed';
        default:
            return 'In progress';
    }
}
