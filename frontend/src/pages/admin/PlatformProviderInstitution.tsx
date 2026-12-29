import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import API from '@/api/api';
import { useFacilities } from '@/features/platform-provider/providers/facilities';
import { startingFacility } from '@/features/platform-provider/providers/keys';
import {
    useAuth,
    canSwitchFacility,
    hasPermission,
    ownInstitutionId
} from '@/auth/useAuth';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { PageHeader } from '@/components/shared/PageHeader';
import PlatformProviderConnectorCourses from '@/components/PlatformProviderConnectorCourses';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/platform-provider/requestTimeout';
import { profileFor } from '@/features/platform-provider/providers';
import {
    enrollFailureTitle,
    requestMessage
} from '@/features/platform-provider/providers/requestMessage';
import {
    useCourseAccess,
    usePlatformCourses
} from '@/features/platform-provider/platformCourses';
import type { ProviderPlatformType, ServerResponseOne } from '@/types';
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
export default function PlatformProviderInstitution() {
    const { user } = useAuth();
    const canChooseFacility = !!user && canSwitchFacility(user);
    // Actions the admin's groups don't allow are hidden; core refuses them
    // anyway.
    const can = (action: 'add' | 'delete') =>
        !!user && hasPermission(user, { screen: 'learning_platforms', action });
    const canEnroll = can('add');
    const canEndAccess = can('delete');
    const facilitiesRead = useFacilities(canChooseFacility);
    const { facilities } = facilitiesRead;
    const [facility, setFacility] = useState(
            startingFacility(undefined, user && ownInstitutionId(user))
        ),
        [provider, setProvider] = useState(0),
        [resident, setResident] = useState(0),
        [chosenCourse, setCourse] = useState(''),
        [busy, setBusy] = useState(false),
        // The resident whose access is waiting for the admin to confirm
        // ending it.
        [ending, setEnding] = useState(0);
    // Counts enrollments and ended access, so the course manager reads
    // residents' course access again.
    const [accessChanged, setAccessChanged] = useState(0);
    const institution = useSWR<ServerResponseOne<Institution>>(
        facility
            ? `/api/platform-provider/institution?facility_id=${facility}`
            : null
    );
    const data = institution.data?.data;
    // Read as the facility approves them, so a platform with schools lists
    // the facility's school's courses.
    const courseList = usePlatformCourses(provider, facility);
    const courses = courseList.data ?? [];
    const coursesLoaded = !!courseList.data;
    const access = useCourseAccess<{
        policies: { course_id: string; decision: string }[] | null;
    }>(provider, facility);
    const loadingCourses =
        !!provider &&
        (courseList.isLoading || access.isLoading) &&
        !(courseList.error ?? access.error);
    const approved = (access.data?.data.policies ?? [])
        .filter((p) => p.decision === 'approved')
        .map((p) => p.course_id);
    // A course withdrawn after it was chosen is no longer chosen.
    const course = approved.includes(chosenCourse) ? chosenCourse : '';
    const scope = `${facility}/${provider}`;
    // The course manager reads the platform when open, so it closes when
    // the facility or platform changes rather than loading out of sight.
    const [coursesOpen, setCoursesOpen] = useState(false);
    function chooseFacility(next: number) {
        setFacility(next);
        chooseProvider(0);
    }
    function chooseProvider(next: number) {
        setProvider(next);
        setResident(0);
        setCourse('');
        setCoursesOpen(false);
    }
    const reloadCourses = () => {
        void courseList.mutate();
        void access.mutate();
    };
    async function enroll() {
        setBusy(true);
        try {
            const body = { user_id: resident, course_id: course };
            const r = await API.post<Request, typeof body>(
                `platform-provider/providers/${provider}/enroll?facility_id=${facility}`,
                body,
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            const who = residentName(resident);
            const what = courses.find((c) => c.id === course)?.name ?? course;
            if (r.success) {
                toast.success(`${who} was enrolled in ${what}.`, {
                    description:
                        r.type === 'one' && r.data.message
                            ? r.data.message
                            : 'Enrollment verified on the platform.'
                });
                // Cleared so the form doesn't call the enrollment just made
                // an existing one.
                setCourse('');
            } else
                toast.error(enrollFailureTitle(r.status, who, what), {
                    description: requestMessage(
                        r,
                        'Enrollment was not confirmed. Review the request status before retrying.'
                    )
                });
            await institution.mutate();
            setAccessChanged((n) => n + 1);
        } finally {
            setBusy(false);
        }
    }
    async function endAccess(userId: number) {
        setBusy(true);
        try {
            const r = await API.post<{ status: string }, object>(
                `platform-provider/providers/${provider}/residents/${userId}/end-access?facility_id=${facility}`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (r.success && r.type === 'one')
                toast.success(
                    r.data.status === 'released'
                        ? 'Platform access ended; reusable seat returned.'
                        : 'Platform access ended; the seat remains counted because its license policy does not permit automatic reuse.'
                );
            else
                toast.error(
                    requestMessage(
                        r,
                        'Platform suspension was not confirmed. The seat remains held; retry after reviewing the account link.'
                    )
                );
            await institution.mutate();
            setAccessChanged((n) => n + 1);
        } finally {
            setBusy(false);
        }
    }
    const platform = data?.platforms.find((p) => p.provider_id === provider);
    const hasSeat =
        resident > 0 &&
        (data?.seats ?? []).some(
            (s) =>
                s.provider_id === provider &&
                s.user_id === resident &&
                s.status === 'active'
        );
    const enrolled =
        resident > 0 &&
        !!course &&
        (data?.enrollments ?? []).some(
            (e) =>
                e.provider_id === provider &&
                e.user_id === resident &&
                e.course_id === course
        );
    // A resident linked to a platform account is enrolled without a seat;
    // enrolling them assigns one.
    const alreadyEnrolled = enrolled && hasSeat;
    // The service lists only seats that still give access.
    const currentSeats = (data?.seats ?? []).filter(
        (s) => s.provider_id === provider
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
    return (
        <div className="p-6 space-y-6 max-w-7xl mx-auto">
            <PageHeader
                title="Resident Enrollment"
                subtitle="Give an existing resident access to approved courses."
            />
            {canChooseFacility ? (
                <label className="grid gap-1 max-w-sm">
                    Facility
                    <Select
                        value={facility ? String(facility) : ''}
                        disabled={busy}
                        onValueChange={(v) => chooseFacility(Number(v))}
                    >
                        <SelectTrigger aria-label="Facility">
                            <SelectValue
                                placeholder={
                                    facilitiesRead.isLoading
                                        ? 'Loading facilities…'
                                        : 'Select facility'
                                }
                            />
                        </SelectTrigger>
                        <SelectContent>
                            {facilities.map((f) => (
                                <SelectItem key={f.id} value={String(f.id)}>
                                    {f.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {facilitiesRead.error && (
                        <span className="flex items-center gap-2 text-sm text-destructive">
                            Unable to load facilities.
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={facilitiesRead.reload}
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
                            <Select
                                value={provider ? String(provider) : ''}
                                disabled={busy}
                                onValueChange={(v) => chooseProvider(Number(v))}
                            >
                                <SelectTrigger aria-label="Platform">
                                    <SelectValue placeholder="Select platform" />
                                </SelectTrigger>
                                <SelectContent>
                                    {data.platforms.map((p) => (
                                        <SelectItem
                                            key={p.provider_id}
                                            value={String(p.provider_id)}
                                        >
                                            {p.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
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
                            {canEnroll && (
                                <>
                                    <div className="grid sm:grid-cols-2 gap-3">
                                        <label className="grid gap-1">
                                            2. Choose a resident
                                            <Select
                                                value={
                                                    resident
                                                        ? String(resident)
                                                        : ''
                                                }
                                                disabled={busy}
                                                onValueChange={(v) =>
                                                    setResident(Number(v))
                                                }
                                            >
                                                <SelectTrigger aria-label="Resident">
                                                    <SelectValue placeholder="Select resident" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {data.residents.map((r) => (
                                                        <SelectItem
                                                            key={r.id}
                                                            value={String(r.id)}
                                                        >
                                                            {r.name_first}{' '}
                                                            {r.name_last} (
                                                            {r.username})
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </label>
                                        <label className="grid gap-1">
                                            3. Choose an approved course
                                            <Select
                                                value={course}
                                                disabled={
                                                    busy || loadingCourses
                                                }
                                                onValueChange={setCourse}
                                            >
                                                <SelectTrigger aria-label="Approved course">
                                                    <SelectValue
                                                        placeholder={
                                                            loadingCourses
                                                                ? 'Loading approved courses…'
                                                                : 'Select approved course'
                                                        }
                                                    />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {courses
                                                        .filter((c) =>
                                                            approved.includes(
                                                                c.id
                                                            )
                                                        )
                                                        .map((c) => (
                                                            <SelectItem
                                                                key={c.id}
                                                                value={c.id}
                                                            >
                                                                {c.name}
                                                            </SelectItem>
                                                        ))}
                                                </SelectContent>
                                            </Select>
                                        </label>
                                    </div>
                                    {!data.residents.length && (
                                        <p>
                                            No active residents exist at this
                                            facility. Add residents through
                                            UnlockEd’s resident management page
                                            first.
                                        </p>
                                    )}
                                    <p className="text-sm text-muted-foreground">
                                        Use a resident already registered in
                                        UnlockEd. Their existing platform
                                        account and seat are reused when
                                        available.
                                    </p>
                                    {hasSeat && (
                                        <p>
                                            This resident already has a seat on
                                            this platform. Enrolling them in
                                            another course uses the same seat.
                                        </p>
                                    )}
                                    {alreadyEnrolled && (
                                        <p>
                                            This resident is already enrolled in
                                            this course.
                                        </p>
                                    )}
                                    {enrolled && !hasSeat && (
                                        <p>
                                            This resident is enrolled in this
                                            course but has no seat, so they
                                            can&apos;t open it. Enrolling them
                                            assigns a seat and keeps their
                                            platform enrollment.
                                        </p>
                                    )}
                                    {platform.enrollment_blocked ? (
                                        <p className="text-sm">
                                            {platform.enrollment_blocked}
                                        </p>
                                    ) : (
                                        platform.available === 0 && (
                                            <p className="text-sm">
                                                No seats remain for a new
                                                resident. Residents with an
                                                active seat may use it for
                                                additional approved courses.
                                            </p>
                                        )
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
                                            !!platform.enrollment_blocked
                                        }
                                        onClick={() => void enroll()}
                                    >
                                        {busy ? 'Working…' : 'Enroll resident'}
                                    </Button>
                                </>
                            )}
                        </>
                    )}
                </section>
            )}
            <div role="status">
                {institution.isLoading && (
                    <p>Loading this facility&apos;s platforms…</p>
                )}
                {institution.error && (
                    <p className="flex flex-wrap items-center gap-2 text-destructive">
                        Unable to load this facility&apos;s platforms.
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void institution.mutate()}
                        >
                            Retry
                        </Button>
                    </p>
                )}
                {!!provider && !!(courseList.error ?? access.error) && (
                    <p className="flex flex-wrap items-center gap-2 text-destructive">
                        {courseList.error?.message ??
                            'Unable to retrieve approved courses.'}
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={reloadCourses}
                        >
                            Retry
                        </Button>
                    </p>
                )}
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
                            {canEndAccess && (
                                <Button
                                    variant="destructive"
                                    disabled={busy}
                                    onClick={() => setEnding(s.user_id)}
                                >
                                    {s.status === 'ending'
                                        ? 'Retry ending access'
                                        : 'End platform access'}
                                </Button>
                            )}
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
                            <PlatformProviderConnectorCourses
                                key={scope}
                                providerId={provider}
                                facilityId={facility}
                                refreshSignal={accessChanged}
                                onLinked={() => void institution.mutate()}
                                wording={
                                    platform
                                        ? profileFor(platform.type)
                                              .catalogWording
                                        : undefined
                                }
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
                                    : courseList.error
                                      ? 'Course name unavailable'
                                      : 'Loading course name…')}{' '}
                            · {requestStatus(r.status)}:{' '}
                            {r.message ||
                                'Retry this resident and course to reconcile an interrupted request.'}
                        </p>
                    ))}
                </details>
            )}
            <ConfirmDialog
                open={!!ending}
                onOpenChange={(open) => {
                    if (!open) setEnding(0);
                }}
                title="End platform access"
                description="End this resident’s access to this platform? Their platform enrollments will be suspended. A reusable seat returns only after suspension is verified; a non-reusable or unverified seat remains counted."
                confirmLabel="End access"
                variant="destructive"
                onConfirm={() => {
                    const userId = ending;
                    setEnding(0);
                    void endAccess(userId);
                }}
            />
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
