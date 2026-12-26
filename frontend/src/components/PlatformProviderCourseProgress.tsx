import useSWR from 'swr';
interface Progress {
    available: boolean;
    completed: number;
    total: number;
    // How far through the course overall, when the platform reports it;
    // it counts parts begun but not finished.
    percent?: number;
}
export default function PlatformProviderCourseProgress({
    providerId,
    courseId
}: {
    providerId: number;
    courseId: string;
}) {
    const { data, error, isLoading } = useSWR<{ data: Progress }, Error>(
        `/api/platform-provider/providers/${providerId}/courses/${encodeURIComponent(courseId)}/progress`,
        { revalidateOnFocus: true }
    );
    const p = data?.data;
    const known =
        !error &&
        p?.available &&
        Number.isInteger(p.total) &&
        p.total > 0 &&
        Number.isInteger(p.completed) &&
        p.completed >= 0 &&
        p.completed <= p.total;
    const reported =
        known &&
        typeof p.percent === 'number' &&
        p.percent >= 0 &&
        p.percent <= 100;
    const percent = !known
        ? 0
        : reported
          ? Math.floor(p.percent!)
          : Math.floor((100 * p.completed) / p.total);
    return (
        <div className="space-y-1 py-2">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span>Course progress</span>
                {known && <span>{percent}%</span>}
            </div>
            {known ? (
                <progress
                    className="block h-3 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-brand [&::-moz-progress-bar]:bg-brand"
                    max={100}
                    value={percent}
                    aria-label={`Course progress ${percent}% complete`}
                />
            ) : (
                <div aria-hidden="true" className="h-3 rounded-full bg-muted" />
            )}
            <p className="text-sm text-muted-foreground" role="status">
                {isLoading
                    ? 'Loading progress…'
                    : !known
                      ? 'Progress unavailable'
                      : reported
                        ? `${percent}% complete; ${p.completed} of ${p.total} required activities finished`
                        : `${p.completed} of ${p.total} required activities completed`}
            </p>
        </div>
    );
}
