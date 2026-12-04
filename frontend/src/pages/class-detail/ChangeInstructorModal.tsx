import { useInstructors } from '@/hooks/useInstructors';
import {
    BulkSessionFieldModal,
    BulkSessionFieldSession
} from './BulkSessionFieldModal';

export type ChangeInstructorSession = BulkSessionFieldSession;

interface ChangeInstructorModalProps {
    open: boolean;
    onClose: () => void;
    classId: number;
    classFacilityId: number;
    sessions: ChangeInstructorSession[];
    onChanged: () => void;
    applyToFuture?: boolean;
    setApplyToFuture?: (apply: boolean) => void;
    futureSessions?: ChangeInstructorSession[];
    showSessionsList?: boolean;
}

const INSTRUCTOR_REASON_OPTIONS = [
    { value: 'instructor_unavailable', label: 'Instructor Unavailable' },
    { value: 'instructor_illness', label: 'Instructor Illness' },
    { value: 'scheduling_conflict', label: 'Scheduling Conflict' },
    { value: 'personal_emergency', label: 'Personal Emergency' },
    { value: 'other', label: 'Other' }
];

export function ChangeInstructorModal(props: ChangeInstructorModalProps) {
    const { classFacilityId, ...rest } = props;
    const instructors = useInstructors(classFacilityId, props.open);
    const options = instructors.map((inst) => ({
        id: inst.id,
        label: `${inst.name_first} ${inst.name_last}`
    }));

    return (
        <BulkSessionFieldModal
            {...rest}
            title="Change Instructor"
            subject="Instructor"
            idPrefix="instructor"
            options={options}
            payloadKey="instructor_id"
            reasonOptions={INSTRUCTOR_REASON_OPTIONS}
        />
    );
}
