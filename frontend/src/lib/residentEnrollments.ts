interface HasEnrollmentStatus {
    enrollment_status?: string;
}

// Cancelled is stored without the "Incomplete:" prefix, so it needs its own
// check to reach the Incomplete Enrollments section.
export function bucketEnrollments<T extends HasEnrollmentStatus>(
    programs: T[]
) {
    return {
        active: programs.filter((p) => p.enrollment_status === 'Enrolled'),
        completed: programs.filter((p) => p.enrollment_status === 'Completed'),
        incomplete: programs.filter(
            (p) =>
                p.enrollment_status === 'Cancelled' ||
                p.enrollment_status?.startsWith('Incomplete:')
        )
    };
}

export function enrollmentStatusLabel(status: string): string {
    if (status === 'Cancelled') return 'Class cancelled';
    return status.replace(/^Incomplete:\s*/, '');
}
