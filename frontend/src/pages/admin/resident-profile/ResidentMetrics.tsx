import { deniedMessage, ScreenName } from '@/types';

interface ResidentMetricsProps {
    overallAttendancePercent: number;
    sessionsAttended: number;
    totalSessions: number;
    activeEnrollments: number;
    completedPrograms: number;
    canViewEnrollments: boolean;
    canViewAttendance: boolean;
}

function MetricCard({
    label,
    value,
    subtitle,
    valueColor,
    valueMargin,
    hiddenScreen
}: {
    label: string;
    value: string | number;
    subtitle: string;
    valueColor: string;
    valueMargin?: boolean;
    // The screen the user can't view, if the value is hidden.
    hiddenScreen?: ScreenName;
}) {
    return (
        <div className="card-block p-4">
            <div className="text-sm text-gray-600 mb-1">{label}</div>
            {hiddenScreen ? (
                <p className="text-sm text-gray-600">
                    {deniedMessage({ screen: hiddenScreen, action: 'view' })}
                </p>
            ) : (
                <>
                    <div
                        className={`text-2xl font-medium ${valueMargin ? 'mb-1' : ''} ${valueColor}`}
                    >
                        {value}
                    </div>
                    <div className="text-xs text-gray-500">{subtitle}</div>
                </>
            )}
        </div>
    );
}

export function ResidentMetrics({
    overallAttendancePercent,
    sessionsAttended,
    totalSessions,
    activeEnrollments,
    completedPrograms,
    canViewEnrollments,
    canViewAttendance
}: ResidentMetricsProps) {
    // Attendance comes with the enrollments, so it needs both.
    const attendanceHiddenBy: ScreenName | undefined = !canViewEnrollments
        ? 'program_enrollments'
        : !canViewAttendance
          ? 'program_attendance'
          : undefined;
    const enrollmentsHiddenBy: ScreenName | undefined = canViewEnrollments
        ? undefined
        : 'program_enrollments';
    return (
        <div className="grid grid-cols-3 gap-4 mb-6">
            <MetricCard
                label="Overall Attendance"
                value={`${overallAttendancePercent}%`}
                subtitle={`${sessionsAttended} of ${totalSessions} sessions`}
                valueColor="text-brand"
                valueMargin
                hiddenScreen={attendanceHiddenBy}
            />
            <MetricCard
                label="Active Enrollments"
                value={activeEnrollments}
                subtitle="Currently enrolled"
                valueColor="text-brand-dark"
                hiddenScreen={enrollmentsHiddenBy}
            />
            <MetricCard
                label="Completed Programs"
                value={completedPrograms}
                subtitle="Successfully finished"
                valueColor="text-brand"
                hiddenScreen={enrollmentsHiddenBy}
            />
        </div>
    );
}
