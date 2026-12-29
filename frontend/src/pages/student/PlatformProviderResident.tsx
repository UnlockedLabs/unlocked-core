import PlatformProviderCourseProgress from '@/components/PlatformProviderCourseProgress';
import { Button } from '@/components/ui/button';
import useSWR from 'swr';
import { PageHeader } from '@/components/shared/PageHeader';
import { ServerResponseOne } from '@/types';
interface Course {
    provider_id: number;
    platform: string;
    course_id: string;
    course_name: string;
}
interface Learning {
    courses: (Course & {
        enrollment_id: string;
        launch_ready: boolean;
        sign_in_launch?: boolean;
        restriction_message?: string;
    })[];
    available_courses?: Course[];
}
// Sent by a launch page whose platform signs residents in with a form post
// (Kolibri), naming where to send the window once sign-in is answered.
const LAUNCH_MESSAGE = 'unlocked-platform-launch';

const LAUNCH_WINDOW =
    'popup=yes,width=1200,height=850,resizable=yes,scrollbars=yes';

// Most platforms sign the resident in themselves, so the window is opened
// with noopener. A sign-in launch keeps the handle: the launch page posts
// where to go next, and once the window has left UnlockEd (the platform has
// set its session) it is sent there.
function openCourse(launchPath: string, signInLaunch: boolean) {
    if (!signInLaunch) {
        window.open(
            launchPath,
            '_blank',
            `${LAUNCH_WINDOW},noopener,noreferrer`
        );
        return;
    }
    const w = window.open(launchPath, '_blank', LAUNCH_WINDOW);
    if (!w) return;
    const onMessage = (e: MessageEvent) => {
        if (e.source !== w || e.origin !== window.location.origin) return;
        const data = e.data as { type?: string; next?: string } | null;
        if (data?.type !== LAUNCH_MESSAGE || !data.next) return;
        window.removeEventListener('message', onMessage);
        let next: URL;
        try {
            next = new URL(data.next);
        } catch {
            return;
        }
        if (next.protocol !== 'https:' && next.protocol !== 'http:') return;
        const started = Date.now();
        const timer = window.setInterval(() => {
            if (w.closed || Date.now() - started > 30000) {
                window.clearInterval(timer);
                return;
            }
            let left = false;
            try {
                void w.location.href;
            } catch {
                left = true;
            }
            if (left) {
                window.clearInterval(timer);
                window.setTimeout(() => {
                    if (!w.closed) w.location.href = next.toString();
                }, 300);
            }
        }, 100);
    };
    window.addEventListener('message', onMessage);
    // Stop listening if no launch page ever writes.
    window.setTimeout(
        () => window.removeEventListener('message', onMessage),
        30000
    );
}

export default function PlatformProviderResident() {
    const { data, error, isLoading } = useSWR<
        ServerResponseOne<Learning>,
        Error
    >('/api/platform-provider/my-learning');
    const assigned = data?.data.courses ?? [],
        available = data?.data.available_courses ?? [];
    return (
        <div className="p-6 max-w-5xl mx-auto space-y-6">
            <PageHeader
                title="Learning Platforms"
                subtitle="Your courses and other approved courses at your facility."
            />
            {isLoading ? (
                <p>Loading your learning platforms…</p>
            ) : error ? (
                <p role="alert">Unable to load your learning platforms.</p>
            ) : (
                <>
                    <section
                        className="space-y-4"
                        aria-labelledby="my-courses-heading"
                    >
                        <h2
                            id="my-courses-heading"
                            className="text-lg font-semibold"
                        >
                            My courses
                        </h2>
                        {!assigned.length && (
                            <p>
                                No courses have been assigned to you yet. Ask
                                your education staff about enrollment.
                            </p>
                        )}
                        {assigned.map((c) => (
                            <article
                                key={`${c.provider_id}/${c.course_id}`}
                                className="rounded-lg border bg-card p-5 space-y-2"
                            >
                                <h3 className="font-semibold">
                                    {c.course_name}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                    {c.platform}
                                </p>
                                <PlatformProviderCourseProgress
                                    providerId={c.provider_id}
                                    courseId={c.course_id}
                                />
                                {c.launch_ready ? (
                                    <Button
                                        variant="brand"
                                        type="button"
                                        onClick={() =>
                                            openCourse(
                                                `/api/platform-provider/providers/${c.provider_id}/courses/${encodeURIComponent(c.course_id)}/launch`,
                                                !!c.sign_in_launch
                                            )
                                        }
                                    >
                                        Open course
                                    </Button>
                                ) : (
                                    <p className="text-sm text-muted-foreground">
                                        {c.restriction_message ??
                                            'Your enrollment is approved. Staff must finish setting up sign-in before you can open it here.'}
                                    </p>
                                )}
                            </article>
                        ))}
                    </section>
                    <section
                        className="space-y-4"
                        aria-labelledby="available-courses-heading"
                    >
                        <h2
                            id="available-courses-heading"
                            className="text-lg font-semibold"
                        >
                            Available courses
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            Other courses approved at your facility. Staff
                            enrollment is required before you can open them.
                        </p>
                        {!available.length && (
                            <p>
                                No additional courses are currently available.
                            </p>
                        )}
                        {available.map((c) => (
                            <article
                                key={`${c.provider_id}/${c.course_id}`}
                                className="rounded-lg border bg-card p-5 space-y-2"
                            >
                                <h3 className="font-semibold">
                                    {c.course_name}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                    {c.platform}
                                </p>
                                <p className="text-sm font-medium">
                                    Ask staff to enroll you
                                </p>
                            </article>
                        ))}
                    </section>
                </>
            )}
        </div>
    );
}
