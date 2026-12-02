import { CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/formatters';
import { ResidentProgramOverview, externalSourceLabel } from '@/types';

interface CompletedProgramsProps {
    programs: ResidentProgramOverview[];
    onViewDetails: (program: ResidentProgramOverview) => void;
    // Attendance and the attendance details need Attendance View.
    canViewAttendance: boolean;
}

export function CompletedPrograms({
    programs,
    onViewDetails,
    canViewAttendance
}: CompletedProgramsProps) {
    return (
        <div className="card-block p-6 mb-6">
            <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-brand-dark">
                    Completed Programs & Achievements
                </h2>
                <Badge className="bg-brand text-white border-brand">
                    {programs.length} Completed
                </Badge>
            </div>
            {programs.length === 0 ? (
                <p className="text-sm text-gray-500">No completed programs</p>
            ) : (
                <div className="space-y-3">
                    {programs.map((program) => {
                        const present = program.present_attendance ?? 0;
                        const absent = program.absent_attendance ?? 0;
                        const total = present + absent;
                        const rate =
                            total > 0 ? Math.round((present / total) * 100) : 0;

                        return (
                            <div
                                key={`${program.program_id}-${program.cohort_id}`}
                                className="flex items-center gap-4 p-4 border border-gray-200 rounded-lg"
                            >
                                <CheckCircle2 className="size-6 text-green-700 shrink-0" />
                                <div className="flex-1">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium text-brand-dark">
                                            {program.program_name}
                                        </span>
                                        {program.is_canvas && (
                                            <Badge className="bg-[#E66000] text-white text-xs">
                                                {externalSourceLabel(
                                                    program.source
                                                )}
                                            </Badge>
                                        )}
                                    </div>
                                    <div className="text-sm text-gray-600 mt-1">
                                        Completed {formatDate(program.end_date)}
                                        {canViewAttendance &&
                                            ` • ${present}/${total} sessions attended (${rate}%)`}
                                    </div>
                                </div>
                                {canViewAttendance && (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => onViewDetails(program)}
                                    >
                                        View Details
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
