import { Attendance, SelectedClassStatus } from './attendance';
import { Room } from './facility';
import { User } from './user';

export interface ClassEventInstance extends ProgramClassEvent {
    event_id: number;
    date: string;
    class_time: string;
    /** Whether attendance was taken, even if the user can't view the records. */
    has_attendance: boolean;
    attendance_records: ProgramClassEventAttendance[];
    is_rescheduled?: boolean;
    rescheduled_to_date?: string;
    rescheduled_from_date?: string;
    override_id?: number;
}

export interface ShortCalendarEvent {
    title: string;
    start: Date;
    end: Date;
}

export interface ProgramClassEventAttendance {
    id: number;
    created_at: Date;
    updated_at: Date;
    event_id: number;
    user_id: number;
    date: string;
    attendance_status: Attendance;
    note: string | null;
}

export interface ProgramClassEvent {
    id: number;
    cohort_id: number;
    duration: string;
    room_id: number;
    room_ref?: Room;
    recurrence_rule: string;
    is_cancelled: boolean;
    instructor_id?: number | null;
    instructor_ref?: User | null;
    reason?: string | null;
    overrides: ProgramClassEventOverride[];
}

export interface ProgramClassEventOverride {
    id: number;
    event_id: number;
    override_rrule: string;
    duration: string;
    room_id?: number;
    room_ref?: Room;
    is_cancelled: boolean;
    reason: string | null;
    linked_override_event_id?: number;
    instructor_id?: number | null;
    instructor_ref?: User | null;
}

export interface FacilityProgramClassEvent extends ProgramClassEvent {
    room: string;
    original_room?: string;
    instructor_name: string;
    original_instructor_name?: string;
    program_id: number;
    program_name: string;
    title: string;
    is_override: boolean;
    start: Date;
    end: Date;
    frequency: string;
    override_id: number;
    linked_override_event: FacilityProgramClassEvent | null;
    credit_types: string;
    class_status: SelectedClassStatus;
    is_canvas_event?: boolean;
    source?: string;
    canvas_timezone?: string;
    // Set on a placeholder standing in for a provider still being fetched; it
    // carries no times and is never rendered on the calendar.
    loading?: boolean;
}

export interface Instructor {
    id: number;
    username: string;
    name_first: string;
    name_last: string;
    email: string;
}

export interface BulkCancelSessionsPreview {
    sessionCount: number;
    upcomingSessionCount: number;
    classCount: number;
    studentCount: number;
    classes: AffectedClass[];
}

export interface AffectedClass {
    classId: number;
    className: string;
    upcomingSessions: number;
    cancelledSessions: number;
    studentCount: number;
}

export interface BulkCancelSessionsRequest {
    instructorId: number;
    startDate: string;
    endDate: string;
    reason: string;
}

export interface InstructorClassData {
    id: number;
    name: string;
    sessionCount: number;
    enrolledCount: number;
    upcomingSessions: number;
    cancelledSessions: number;
    startTime: string;
    duration: string;
    room: string;
    sessionDates: string[];
}

export interface BulkCancelSessionsResponse {
    success: boolean;
    sessionCount: number;
    classCount: number;
    studentCount: number;
    alreadyCancelledCount?: number;
    message?: string;
    classes: AffectedClass[];
}
