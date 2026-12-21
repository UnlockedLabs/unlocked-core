import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useCanvasLoadingPoll } from '@/hooks/useCanvasLoadingPoll';
import useSWR from 'swr';
import { toast } from 'sonner';
import {
    ArrowRight,
    BookOpen,
    ChevronDown,
    ChevronUp,
    DollarSign,
    Edit,
    Loader2,
    MoreVertical,
    Trash2
} from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { NoDataDash } from '@/components/shared';
import API from '@/api/api';
import {
    Cohort,
    ProgramOverview,
    SelectedClassStatus,
    ServerResponseMany,
    ServerResponseOne,
    classCountsTowardRates,
    externalSourceLabel
} from '@/types';
import { programTypeColors } from '@/pages/program-detail/constants';
import Breadcrumbs from '@/components/navigation/Breadcrumbs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
    ArchiveConfirmDialog,
    CannotArchiveDialog,
    ReactivateDialog,
    DeleteProgramDialog
} from '@/components/programs/ProgramDialogs';
import { canUseCosts, hasPermission, useAuth } from '@/auth/useAuth';
import EditProgramDialog from '@/pages/program-detail/EditProgramDialog';
import { ProgramCostFormModal } from '@/components/programs/ProgramCostFormModal';
import { ProgramCostSection } from '@/components/programs/ProgramCostSection';
import { ProgramCostFacilityTable } from '@/components/programs/ProgramCostFacilityTable';
import { ProgramCost, ProgramCostSummary } from '@/types/cost';
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger
} from '@/components/ui/tooltip';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/components/ui/table';
import { getInstructorName } from '@/lib/formatters';
import { ANALYTICS_EVENTS, captureEvent } from '@/lib/events';

const classStatusColors: Record<string, string> = {
    Active: 'bg-green-100 text-green-700 border-green-200',
    Scheduled: 'bg-blue-100 text-blue-700 border-blue-200',
    Cancelled: 'bg-red-100 text-red-700 border-red-200',
    Completed: 'bg-gray-100 text-gray-700 border-gray-200',
    Paused: 'bg-yellow-100 text-yellow-700 border-yellow-200'
};

const formatDateRange = (
    startDate?: string | null,
    endDate?: string | null
) => {
    if (!startDate) {
        return '—';
    }
    const formatUTCDate = (dateStr: string) => {
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime()) || d.getFullYear() < 1900) return '—';
        return d.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC'
        });
    };
    const startFormatted = formatUTCDate(startDate);
    if (!endDate) {
        return `${startFormatted} - Ongoing`;
    }

    const endFormatted = formatUTCDate(endDate);

    return `${startFormatted} - ${endFormatted}`;
};

const formatEnum = (value: string): string => value.replace(/_/g, ' ');

const weekdayAbbreviations: Record<string, string> = {
    Monday: 'Mon',
    Tuesday: 'Tue',
    Wednesday: 'Wed',
    Thursday: 'Thu',
    Friday: 'Fri',
    Saturday: 'Sat',
    Sunday: 'Sun'
};

const abbreviateScheduleDays = (schedule?: string): string => {
    if (!schedule) return '';
    const [daysPart] = schedule.split(' • ');
    const abbreviatedDays = daysPart
        .split(',')
        .map((day) => {
            const trimmed = day.trim();
            return weekdayAbbreviations[trimmed] ?? trimmed;
        })
        .join(', ');
    return abbreviatedDays;
};

interface FacilityStat {
    facilityId: number;
    facilityName: string;
    classes: Cohort[];
    totalClasses: number;
    activeClasses: number;
    totalEnrolled: number;
    currentEnrollments: number;
    historicalEnrollments: number;
    totalCapacity: number;
    utilization: number;
    completionRate: number | null;
    attendanceRate: number | null;
}

export default function ProgramOverviewStatewide() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const canEditProgram =
        !!user && hasPermission(user, { screen: 'programs', action: 'edit' });
    const canDeleteProgram =
        !!user && hasPermission(user, { screen: 'programs', action: 'delete' });
    const { program_id } = useParams<{ program_id: string }>();
    const [expandedFacilities, setExpandedFacilities] = useState<
        Record<number, boolean>
    >({});
    const [sortColumn, setSortColumn] = useState<
        'facility' | 'classes' | 'enrolled' | 'completion'
    >('facility');
    const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
    const [showArchiveDialog, setShowArchiveDialog] = useState(false);
    const [showCannotArchiveDialog, setShowCannotArchiveDialog] =
        useState(false);
    const [showReactivateDialog, setShowReactivateDialog] = useState(false);
    const [showDeleteDialog, setShowDeleteDialog] = useState(false);
    const [showEditDialog, setShowEditDialog] = useState(false);
    const [showCostDialog, setShowCostDialog] = useState(false);
    // The record the cost form edits, or the facility it adds one for; empty
    // to add from scratch.
    const [costTarget, setCostTarget] = useState<{
        facilityId?: number;
        cost?: ProgramCost;
    }>({});
    const [facilityTab, setFacilityTab] = useState<'performance' | 'cost'>(
        'performance'
    );
    const canAddCost = canUseCosts(user, 'add');
    const canEditCost = canUseCosts(user, 'edit');
    const [archiveCheckLoading, setArchiveCheckLoading] = useState(false);
    const [archiveBlockingFacilities, setArchiveBlockingFacilities] = useState<
        string[]
    >([]);

    const { data: programResp, mutate: mutateProgram } = useSWR<
        ServerResponseOne<ProgramOverview>
    >(`/api/programs/${program_id}`);
    const program = programResp?.data;
    const { exhausted: detailPollExhausted } = useCanvasLoadingPoll(
        !!program?.loading,
        mutateProgram
    );

    const { data: deleteCheckResp, mutate: mutateDeleteCheck } = useSWR<
        ServerResponseOne<{
            can_delete: boolean;
            blockers: {
                classes?: number;
                enrollments?: number;
                completions?: number;
                attendance_flags?: number;
            };
        }>
    >(program_id ? `/api/programs/${program_id}/delete-check` : null);
    const canDelete = deleteCheckResp?.data?.can_delete ?? false;
    const deleteBlockers = deleteCheckResp?.data?.blockers;
    const deleteBlockerReason = (() => {
        if (canDelete || !deleteBlockers) return null;
        if ((deleteBlockers.classes ?? 0) > 0)
            return 'Cannot delete program with existing classes';
        if ((deleteBlockers.enrollments ?? 0) > 0)
            return 'Cannot delete program with active enrollments';
        if ((deleteBlockers.completions ?? 0) > 0)
            return 'Cannot delete program with completion records';
        if ((deleteBlockers.attendance_flags ?? 0) > 0)
            return 'Cannot delete program with attendance records';
        return 'Cannot delete program';
    })();

    const { data: classesResp, isLoading: classesLoading } = useSWR<
        ServerResponseMany<Cohort>
    >(`/api/programs/${program_id}/classes?all=true&order_by=ps.start_dt asc`);
    const classes = useMemo(() => classesResp?.data ?? [], [classesResp?.data]);
    const isCanvasProgram = (program?.id ?? 0) >= 100_000_000;
    const sourceLabel = externalSourceLabel(program?.source);

    const showCosts = !!program && !isCanvasProgram && canUseCosts(user);
    const {
        data: costResp,
        error: costError,
        mutate: mutateCosts
    } = useSWR<ServerResponseOne<ProgramCostSummary>, Error>(
        showCosts ? `/api/programs/${program_id}/costs/summary` : null
    );
    // Once for each program whose cost section shows.
    useEffect(() => {
        if (showCosts) {
            captureEvent(ANALYTICS_EVENTS.ProgramCostViewOpened, {
                view: 'statewide_section'
            });
        }
    }, [showCosts, program_id]);

    function showFacilityCosts() {
        if (facilityTab === 'cost') return;
        setFacilityTab('cost');
        captureEvent(ANALYTICS_EVENTS.ProgramCostViewOpened, {
            view: 'facility_comparison'
        });
    }

    async function handleArchiveCheck() {
        if (!program || archiveCheckLoading) return;
        setArchiveCheckLoading(true);
        const resp = await API.get<{ facilities: string[] }>(
            `programs/${program.id}/archive-check`
        );
        setArchiveCheckLoading(false);

        if (!resp.success) {
            toast.error(resp.message || 'Unable to check active class status.');
            return;
        }

        const blocking =
            (resp.data as { facilities: string[] }).facilities ?? [];
        if (blocking.length > 0) {
            setArchiveBlockingFacilities(blocking);
            setShowCannotArchiveDialog(true);
            return;
        }

        setShowArchiveDialog(true);
    }

    async function handleProgramStatusChange(newStatus: string) {
        if (!program) return;
        const body: Record<string, unknown> = {};
        if (newStatus === 'Archived') {
            body.archived_at = new Date().toISOString();
            body.is_active = false;
        } else {
            body.is_active = newStatus === 'Available';
            if (program.archived_at) {
                body.archived_at = null;
            }
        }

        const resp = await API.patch<
            { updated: boolean; message: string },
            Record<string, unknown>
        >(`programs/${program.id}/status`, body);
        const statusUpdated =
            !Array.isArray(resp.data) && resp.data?.updated !== false;
        if (resp.success && statusUpdated) {
            const successMessage =
                newStatus === 'Archived'
                    ? `${program.name} has been archived`
                    : 'Program status updated';
            toast.success(successMessage);
            void mutateProgram();
        } else {
            toast.error(resp.message || 'Failed to update program status');
        }
    }

    async function handleReactivate(isActive: boolean) {
        if (!program) return;
        const resp = await API.patch<
            { updated: boolean; message: string },
            Record<string, unknown>
        >(`programs/${program.id}/status`, {
            archived_at: null,
            is_active: isActive
        });
        const statusUpdated =
            !Array.isArray(resp.data) && resp.data?.updated !== false;
        if (resp.success && statusUpdated) {
            toast.success(`${program.name} has been reactivated`);
            void mutateProgram();
        } else {
            toast.error(resp.message || 'Failed to reactivate program');
        }
    }

    async function handleDeleteProgram(): Promise<boolean> {
        if (!program) return false;
        const resp = await API.delete(`programs/${program.id}`);
        if (resp.success) {
            toast.success(`Program "${program.name}" has been deleted`);
            void navigate('/programs');
            return true;
        }
        if (resp.status === 409) {
            void mutateDeleteCheck();
        }
        toast.error(resp.message || 'Failed to delete program');
        return false;
    }

    const facilityList = useMemo(() => {
        if (program?.facilities?.length) {
            return program.facilities;
        }
        const byId = new Map<number, { id: number; name: string }>();
        classes.forEach((cls) => {
            if (!byId.has(cls.facility_id)) {
                byId.set(cls.facility_id, {
                    id: cls.facility_id,
                    name: cls.facility_name
                });
            }
        });
        return Array.from(byId.values());
    }, [program?.facilities, classes]);

    const facilityStats = useMemo<FacilityStat[]>(
        () =>
            facilityList.map((facility) => {
                const facilityClasses = classes.filter(
                    (cls) => cls.facility_id === facility.id
                );
                const activeClasses = facilityClasses.filter(
                    (cls) => cls.status === SelectedClassStatus.Active
                ).length;
                const startedClasses = facilityClasses.filter((cls) =>
                    classCountsTowardRates(cls.status)
                );
                const totalEnrolled = facilityClasses.reduce(
                    (sum, cls) => sum + (cls.enrolled ?? 0),
                    0
                );
                const totalCapacity = facilityClasses.reduce(
                    (sum, cls) => sum + (cls.capacity ?? 0),
                    0
                );
                const utilization =
                    totalCapacity > 0
                        ? (totalEnrolled / totalCapacity) * 100
                        : 0;
                // rate_eligible_* carry the server's enrollment_ended_at predicate,
                // so a facility row uses the same rule as the program-level rate.
                const completions = startedClasses.reduce(
                    (sum, cls) => sum + (cls.rate_eligible_completions ?? 0),
                    0
                );
                const historicalEnrollments = startedClasses.reduce(
                    (sum, cls) => sum + (cls.rate_eligible_enrollments ?? 0),
                    0
                );
                const completionRate =
                    historicalEnrollments > 0
                        ? (completions / historicalEnrollments) * 100
                        : null;
                const attendanceSamples = facilityClasses
                    .map((cls) =>
                        typeof cls.attendance_rate === 'number'
                            ? cls.attendance_rate
                            : null
                    )
                    .filter((rate): rate is number => rate !== null);
                const attendanceRate =
                    attendanceSamples.length > 0
                        ? attendanceSamples.reduce(
                              (sum, rate) => sum + rate,
                              0
                          ) / attendanceSamples.length
                        : null;

                return {
                    facilityId: facility.id,
                    facilityName: facility.name,
                    classes: facilityClasses,
                    totalClasses: facilityClasses.length,
                    activeClasses,
                    totalEnrolled,
                    currentEnrollments: totalEnrolled,
                    historicalEnrollments,
                    totalCapacity,
                    utilization,
                    completionRate,
                    attendanceRate
                };
            }),
        [facilityList, classes]
    );

    const sortedFacilityStats = useMemo(() => {
        return [...facilityStats].sort((a, b) => {
            let aVal: number | string;
            let bVal: number | string;

            switch (sortColumn) {
                case 'facility':
                    aVal = a.facilityName;
                    bVal = b.facilityName;
                    break;
                case 'classes':
                    aVal = a.totalClasses;
                    bVal = b.totalClasses;
                    break;
                case 'enrolled':
                    aVal = a.totalEnrolled;
                    bVal = b.totalEnrolled;
                    break;
                case 'completion':
                    aVal = a.completionRate ?? -1;
                    bVal = b.completionRate ?? -1;
                    break;
                default:
                    return 0;
            }

            if (typeof aVal === 'string' && typeof bVal === 'string') {
                return sortDirection === 'asc'
                    ? aVal.localeCompare(bVal)
                    : bVal.localeCompare(aVal);
            }

            return sortDirection === 'asc'
                ? (aVal as number) - (bVal as number)
                : (bVal as number) - (aVal as number);
        });
    }, [facilityStats, sortColumn, sortDirection]);

    const totalClasses = classes.length;
    const totalEnrolled = classes.reduce((sum, cls) => sum + cls.enrolled, 0);
    const totalCapacity = classes.reduce((sum, cls) => sum + cls.capacity, 0);
    const avgAttendanceRate = useMemo(() => {
        const attendanceSamples = classes
            .map((cls) =>
                typeof cls.attendance_rate === 'number'
                    ? cls.attendance_rate
                    : null
            )
            .filter((rate): rate is number => rate !== null);
        if (attendanceSamples.length === 0) return null;
        const total = attendanceSamples.reduce((sum, rate) => sum + rate, 0);
        return Math.round(total / attendanceSamples.length);
    }, [classes]);
    // The server decides whether a completion rate exists at all; null means
    // "no rate-eligible data", not "no answer". Recomputing it here from class
    // rollups would override that deliberate null with a number built from a
    // looser rule, which is the misleading value this page exists to avoid.
    const avgCompletionRate =
        program?.completion_rate != null
            ? Math.round(program.completion_rate)
            : null;

    const toggleSort = (column: typeof sortColumn) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
        } else {
            setSortColumn(column);
            setSortDirection('asc');
        }
    };

    const toggleFacilityExpanded = (facilityId: number) => {
        setExpandedFacilities((prev) => ({
            ...prev,
            [facilityId]: !prev[facilityId]
        }));
    };

    const handleViewAtFacility = (facilityId: number) => {
        if (!program) return;
        void navigate(`/programs/${program.id}?facility_id=${facilityId}`);
    };

    const openCostDialog = (
        target: { facilityId?: number; cost?: ProgramCost } = {}
    ) => {
        setCostTarget(target);
        setShowCostDialog(true);
    };

    if (!program) {
        return (
            <div className="flex items-center justify-center h-64">
                <p className="text-muted-foreground">Loading program...</p>
            </div>
        );
    }

    if (program.loading) {
        return (
            <div className="min-h-screen bg-surface-hover">
                <div className="bg-white border-b border-gray-200">
                    <div className="max-w-7xl mx-auto px-6 py-6">
                        <div className="flex items-start gap-6">
                            <Skeleton className="h-18 w-18 rounded-lg" />
                            <div className="flex-1 space-y-3">
                                <Skeleton className="h-7 w-64" />
                                <Skeleton className="h-4 w-96" />
                                <div className="flex items-center gap-2 mt-2">
                                    {detailPollExhausted ? (
                                        <span className="text-sm text-amber-600">
                                            Taking longer than expected —{' '}
                                            <button
                                                className="underline"
                                                onClick={() =>
                                                    window.location.reload()
                                                }
                                            >
                                                refresh to retry
                                            </button>
                                        </span>
                                    ) : (
                                        <>
                                            <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                                            <span className="text-sm text-blue-600">
                                                Syncing {sourceLabel} data, this
                                                may take a moment…
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-4 gap-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <Skeleton key={i} className="h-24 rounded-lg" />
                    ))}
                </div>
            </div>
        );
    }

    const programStatus = program.archived_at
        ? 'Archived'
        : program.is_active
          ? 'Available'
          : 'Inactive';
    const breadcrumbs = [
        { label: 'Dashboard', href: '/dashboard' },
        { label: 'Programs', href: '/programs' },
        { label: program.name }
    ];
    const fundingTypeLabel = program.funding_type
        ? formatEnum(program.funding_type)
        : '';
    const showCostTable = showCosts && facilityTab === 'cost';

    return (
        <div className="flex-1 bg-surface-hover">
            {isCanvasProgram && (
                <div className="bg-blue-50 border-b border-blue-200">
                    <div className="max-w-7xl mx-auto px-6 py-3 flex items-center gap-2 text-sm text-blue-700">
                        <BookOpen className="size-4 shrink-0" />
                        <span>
                            This program is managed externally in {sourceLabel}.
                            Data is read-only.
                        </span>
                    </div>
                </div>
            )}
            <div className="max-w-7xl mx-auto px-6 py-8">
                <Breadcrumbs items={breadcrumbs} className="mb-6" />

                <div className="flex items-start justify-between mb-8">
                    <div className="flex items-start gap-4">
                        <div>
                            <h1 className="text-brand-dark mb-2">
                                {program.name}
                            </h1>
                            <p className="text-gray-600 max-w-3xl">
                                {program.description}
                            </p>
                            <div className="flex flex-wrap gap-2 mt-3">
                                {program.program_types.map((pt) => (
                                    <Badge
                                        key={pt.program_type}
                                        variant="outline"
                                        className={
                                            programTypeColors[
                                                pt.program_type
                                            ] ??
                                            'bg-gray-100 text-gray-700 border-gray-200'
                                        }
                                    >
                                        {formatEnum(pt.program_type)}
                                    </Badge>
                                ))}
                            </div>
                        </div>
                    </div>
                    <div className="flex gap-2">
                        {!isCanvasProgram &&
                            canEditProgram &&
                            programStatus === 'Available' && (
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        void handleProgramStatusChange(
                                            'Inactive'
                                        );
                                    }}
                                    className="gap-2 focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                                >
                                    Mark as Inactive
                                </Button>
                            )}
                        {!isCanvasProgram &&
                            canEditProgram &&
                            programStatus === 'Inactive' && (
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        void handleProgramStatusChange(
                                            'Available'
                                        );
                                    }}
                                    className="gap-2 bg-brand hover:bg-brand-dark text-white border-brand focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                                >
                                    Mark as Available
                                </Button>
                            )}
                        {!isCanvasProgram && programStatus === 'Archived' && (
                            <Badge
                                variant="outline"
                                className="bg-gray-200 text-gray-700 border-gray-400 px-4 py-2"
                            >
                                Archived
                            </Badge>
                        )}
                        {!isCanvasProgram && canEditProgram && (
                            <Button
                                variant="outline"
                                onClick={() => setShowEditDialog(true)}
                                className="gap-2 border-gray-300 focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                            >
                                <Edit className="size-4" />
                                Edit Program
                            </Button>
                        )}
                        {!isCanvasProgram && canAddCost && (
                            <Button
                                variant="outline"
                                onClick={() => openCostDialog()}
                                disabled={
                                    classesLoading &&
                                    !program?.facilities?.length
                                }
                                className="gap-2 border-gray-300 focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                            >
                                <DollarSign className="size-4" />
                                Add Cost
                            </Button>
                        )}
                        {!isCanvasProgram &&
                            (canEditProgram || canDeleteProgram) && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-9 w-9 p-0 hover:bg-gray-100 focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                                        >
                                            <MoreVertical className="size-5" />
                                            <span className="sr-only">
                                                Open menu
                                            </span>
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                        align="end"
                                        className="w-48 p-1"
                                    >
                                        {canEditProgram &&
                                            (programStatus === 'Archived' ? (
                                                <DropdownMenuItem
                                                    onClick={() =>
                                                        setShowReactivateDialog(
                                                            true
                                                        )
                                                    }
                                                >
                                                    Reactivate Program
                                                </DropdownMenuItem>
                                            ) : (
                                                <DropdownMenuItem
                                                    onClick={() =>
                                                        void handleArchiveCheck()
                                                    }
                                                    disabled={
                                                        archiveCheckLoading
                                                    }
                                                    className="text-orange-600"
                                                >
                                                    Archive Program
                                                </DropdownMenuItem>
                                            ))}
                                        {canEditProgram && canDeleteProgram && (
                                            <DropdownMenuSeparator />
                                        )}
                                        {canDeleteProgram && (
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <div>
                                                        <DropdownMenuItem
                                                            onClick={() =>
                                                                setShowDeleteDialog(
                                                                    true
                                                                )
                                                            }
                                                            disabled={
                                                                !canDelete
                                                            }
                                                            className="text-red-600 hover:bg-red-50 transition-colors flex items-center gap-2"
                                                        >
                                                            <Trash2 className="size-4" />
                                                            Delete Program
                                                        </DropdownMenuItem>
                                                    </div>
                                                </TooltipTrigger>
                                                {!canDelete &&
                                                    deleteBlockerReason && (
                                                        <TooltipContent side="left">
                                                            {
                                                                deleteBlockerReason
                                                            }
                                                        </TooltipContent>
                                                    )}
                                            </Tooltip>
                                        )}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                    </div>
                </div>

                <div
                    className={`grid ${isCanvasProgram ? 'grid-cols-3' : 'grid-cols-4'} gap-6 mb-8`}
                >
                    <div className="card-block p-6">
                        <div className="text-sm text-gray-600 mb-2">
                            Total Enrollment
                        </div>
                        <div className="text-3xl text-brand-dark mb-1">
                            {totalEnrolled}
                        </div>
                        {!isCanvasProgram && totalCapacity > 0 && (
                            <div className="text-xs text-gray-500">
                                of {totalCapacity} capacity
                            </div>
                        )}
                    </div>
                    <div className="card-block p-6">
                        <div className="text-sm text-gray-600 mb-2">
                            Total Classes
                        </div>
                        <div className="text-3xl text-brand-dark mb-1">
                            {totalClasses}
                        </div>
                        <div className="text-xs text-gray-500">
                            across {facilityList.length} facilities
                        </div>
                    </div>
                    <div className="card-block p-6">
                        <div className="text-sm text-gray-600 mb-2">
                            Avg Completion Rate
                        </div>
                        {avgCompletionRate !== null ? (
                            <div className="text-3xl text-brand-dark mb-1">
                                {avgCompletionRate}%
                            </div>
                        ) : (
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <div className="text-3xl text-brand-dark mb-1 cursor-help w-fit">
                                        <NoDataDash />
                                    </div>
                                </TooltipTrigger>
                                <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                    No residents have reached completion
                                    eligibility yet
                                </TooltipContent>
                            </Tooltip>
                        )}
                        <div className="text-xs text-gray-500">
                            of historical residents
                        </div>
                    </div>
                    {!isCanvasProgram && (
                        <div className="card-block p-6">
                            <div className="text-sm text-gray-600 mb-2">
                                Avg Attendance Rate
                            </div>
                            {avgAttendanceRate !== null ? (
                                <div className="text-3xl text-brand-dark mb-1">
                                    {avgAttendanceRate}%
                                </div>
                            ) : (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <div className="text-3xl text-brand-dark mb-1 cursor-help w-fit">
                                            <NoDataDash />
                                        </div>
                                    </TooltipTrigger>
                                    <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                        {totalClasses === 0
                                            ? 'No classes have been created for this program yet'
                                            : 'No classes have started taking attendance yet'}
                                    </TooltipContent>
                                </Tooltip>
                            )}
                            <div className="text-xs text-gray-500">
                                across all classes
                            </div>
                        </div>
                    )}
                </div>

                {showCosts && (
                    <ProgramCostSection
                        summary={costResp?.data}
                        failed={!!costError && !costResp}
                        fundingTypeLabel={fundingTypeLabel}
                        onAddCost={
                            canAddCost ? () => openCostDialog() : undefined
                        }
                        onReviewClasses={handleViewAtFacility}
                    />
                )}

                <div className="card-block">
                    <div className="p-6 border-b border-gray-200 flex items-start justify-between gap-4">
                        <div>
                            <h2 className="text-brand-dark">
                                Performance by Facility
                            </h2>
                            <p className="text-sm text-gray-600 mt-1">
                                Compare how this program performs across
                                different facilities
                            </p>
                        </div>
                        {showCosts && (
                            <div className="flex gap-2 shrink-0">
                                <Button
                                    variant={
                                        facilityTab === 'performance'
                                            ? 'brand'
                                            : 'outline'
                                    }
                                    size="sm"
                                    aria-pressed={facilityTab === 'performance'}
                                    onClick={() =>
                                        setFacilityTab('performance')
                                    }
                                >
                                    Performance
                                </Button>
                                <Button
                                    variant={
                                        facilityTab === 'cost'
                                            ? 'brand'
                                            : 'outline'
                                    }
                                    size="sm"
                                    aria-pressed={facilityTab === 'cost'}
                                    onClick={showFacilityCosts}
                                >
                                    Cost
                                </Button>
                            </div>
                        )}
                    </div>

                    {showCostTable &&
                        (costResp?.data ? (
                            <ProgramCostFacilityTable
                                summary={costResp.data}
                                onAddCost={
                                    canAddCost
                                        ? (facilityId) =>
                                              openCostDialog({ facilityId })
                                        : undefined
                                }
                                onEditCost={
                                    canEditCost
                                        ? (cost) => openCostDialog({ cost })
                                        : undefined
                                }
                            />
                        ) : (
                            <p className="px-6 py-8 text-center text-sm text-gray-500">
                                {costError
                                    ? 'Failed to load cost. Please try again.'
                                    : 'Loading cost…'}
                            </p>
                        ))}
                    {!showCostTable && (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-12" />
                                    <TableHead
                                        className="cursor-pointer hover:bg-gray-50"
                                        onClick={() => toggleSort('facility')}
                                    >
                                        <div className="flex items-center gap-2">
                                            Facility
                                            {sortColumn === 'facility' &&
                                                (sortDirection === 'asc' ? (
                                                    <ChevronUp className="size-4" />
                                                ) : (
                                                    <ChevronDown className="size-4" />
                                                ))}
                                        </div>
                                    </TableHead>
                                    <TableHead
                                        className="cursor-pointer hover:bg-gray-50"
                                        onClick={() => toggleSort('classes')}
                                    >
                                        <div className="flex items-center gap-2">
                                            Classes
                                            {sortColumn === 'classes' &&
                                                (sortDirection === 'asc' ? (
                                                    <ChevronUp className="size-4" />
                                                ) : (
                                                    <ChevronDown className="size-4" />
                                                ))}
                                        </div>
                                    </TableHead>
                                    <TableHead
                                        className="cursor-pointer hover:bg-gray-50"
                                        onClick={() => toggleSort('enrolled')}
                                    >
                                        <div className="flex items-center gap-2">
                                            Enrolled
                                            {sortColumn === 'enrolled' &&
                                                (sortDirection === 'asc' ? (
                                                    <ChevronUp className="size-4" />
                                                ) : (
                                                    <ChevronDown className="size-4" />
                                                ))}
                                        </div>
                                    </TableHead>
                                    {!isCanvasProgram && (
                                        <TableHead>Utilization</TableHead>
                                    )}
                                    <TableHead
                                        className="cursor-pointer hover:bg-gray-50"
                                        onClick={() => toggleSort('completion')}
                                    >
                                        <div className="flex items-center gap-2">
                                            Completion
                                            {sortColumn === 'completion' &&
                                                (sortDirection === 'asc' ? (
                                                    <ChevronUp className="size-4" />
                                                ) : (
                                                    <ChevronDown className="size-4" />
                                                ))}
                                        </div>
                                    </TableHead>
                                    {!isCanvasProgram && (
                                        <TableHead>Attendance</TableHead>
                                    )}
                                    <TableHead className="w-32" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {sortedFacilityStats.map((stat) => {
                                    const isExpanded =
                                        expandedFacilities[stat.facilityId];

                                    return (
                                        <Fragment key={stat.facilityId}>
                                            <TableRow
                                                className="hover:bg-gray-50 cursor-pointer"
                                                onClick={() =>
                                                    toggleFacilityExpanded(
                                                        stat.facilityId
                                                    )
                                                }
                                            >
                                                <TableCell>
                                                    {isExpanded ? (
                                                        <ChevronUp className="size-4 text-gray-600" />
                                                    ) : (
                                                        <ChevronDown className="size-4 text-gray-600" />
                                                    )}
                                                </TableCell>
                                                <TableCell>
                                                    <div className="font-medium text-brand-dark">
                                                        {stat.facilityName}
                                                    </div>
                                                </TableCell>
                                                <TableCell>
                                                    <div>
                                                        <div className="font-medium">
                                                            {stat.activeClasses}{' '}
                                                            <Tooltip>
                                                                <TooltipTrigger
                                                                    asChild
                                                                >
                                                                    <span className="text-gray-500 cursor-help">
                                                                        active
                                                                    </span>
                                                                </TooltipTrigger>
                                                                <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                                    Classes
                                                                    currently
                                                                    running with
                                                                    enrolled
                                                                    residents
                                                                </TooltipContent>
                                                            </Tooltip>
                                                        </div>
                                                        <Tooltip>
                                                            <TooltipTrigger
                                                                asChild
                                                            >
                                                                <div className="text-sm text-gray-500 cursor-help w-fit">
                                                                    {
                                                                        stat.totalClasses
                                                                    }{' '}
                                                                    total
                                                                </div>
                                                            </TooltipTrigger>
                                                            <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                                All classes for
                                                                this program
                                                                (active,
                                                                completed, and
                                                                scheduled)
                                                            </TooltipContent>
                                                        </Tooltip>
                                                    </div>
                                                </TableCell>
                                                <TableCell>
                                                    <div>
                                                        <div className="font-medium">
                                                            {
                                                                stat.currentEnrollments
                                                            }{' '}
                                                            <Tooltip>
                                                                <TooltipTrigger
                                                                    asChild
                                                                >
                                                                    <span className="text-gray-500 cursor-help">
                                                                        current
                                                                    </span>
                                                                </TooltipTrigger>
                                                                <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                                    Residents
                                                                    currently
                                                                    enrolled in
                                                                    this
                                                                    program. A
                                                                    single
                                                                    resident can
                                                                    be enrolled
                                                                    in more than
                                                                    one class.
                                                                </TooltipContent>
                                                            </Tooltip>
                                                        </div>
                                                    </div>
                                                </TableCell>
                                                {!isCanvasProgram && (
                                                    <TableCell>
                                                        <div className="flex items-center gap-2">
                                                            <div className="flex-1 bg-gray-200 rounded-full h-2">
                                                                <div
                                                                    className="bg-brand rounded-full h-2"
                                                                    style={{
                                                                        width: `${Math.min(
                                                                            stat.utilization,
                                                                            100
                                                                        )}%`
                                                                    }}
                                                                />
                                                            </div>
                                                            <Tooltip>
                                                                <TooltipTrigger
                                                                    asChild
                                                                >
                                                                    <span className="text-sm text-gray-600 w-12 cursor-help">
                                                                        {Math.round(
                                                                            stat.utilization
                                                                        )}
                                                                        %
                                                                    </span>
                                                                </TooltipTrigger>
                                                                <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                                    Percentage
                                                                    of available
                                                                    capacity
                                                                    currently
                                                                    filled
                                                                </TooltipContent>
                                                            </Tooltip>
                                                        </div>
                                                    </TableCell>
                                                )}
                                                <TableCell>
                                                    <Tooltip>
                                                        <TooltipTrigger asChild>
                                                            <span
                                                                className={`text-sm font-medium cursor-help ${
                                                                    stat.completionRate ===
                                                                    null
                                                                        ? 'text-gray-500'
                                                                        : stat.completionRate >=
                                                                            75
                                                                          ? 'text-green-700'
                                                                          : stat.completionRate >=
                                                                              50
                                                                            ? 'text-yellow-700'
                                                                            : 'text-red-700'
                                                                }`}
                                                            >
                                                                {stat.completionRate !==
                                                                null ? (
                                                                    `${Math.round(stat.completionRate)}%`
                                                                ) : (
                                                                    <NoDataDash />
                                                                )}
                                                            </span>
                                                        </TooltipTrigger>
                                                        <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                            {stat.completionRate !==
                                                            null
                                                                ? 'Percentage of residents who successfully completed the program out of all who have finished (not including current enrollments)'
                                                                : stat.totalClasses ===
                                                                    0
                                                                  ? 'No classes at this facility yet'
                                                                  : 'No residents have reached completion eligibility yet'}
                                                        </TooltipContent>
                                                    </Tooltip>
                                                </TableCell>
                                                {!isCanvasProgram && (
                                                    <TableCell>
                                                        <Tooltip>
                                                            <TooltipTrigger
                                                                asChild
                                                            >
                                                                <span
                                                                    className={`text-sm font-medium cursor-help ${
                                                                        stat.attendanceRate ===
                                                                        null
                                                                            ? 'text-gray-500'
                                                                            : stat.attendanceRate >=
                                                                                85
                                                                              ? 'text-green-700'
                                                                              : stat.attendanceRate >=
                                                                                  70
                                                                                ? 'text-yellow-700'
                                                                                : 'text-red-700'
                                                                    }`}
                                                                >
                                                                    {stat.attendanceRate !==
                                                                    null ? (
                                                                        `${Math.round(stat.attendanceRate)}%`
                                                                    ) : (
                                                                        <NoDataDash />
                                                                    )}
                                                                </span>
                                                            </TooltipTrigger>
                                                            <TooltipContent className="bg-brand-dark text-white max-w-xs">
                                                                {stat.attendanceRate !==
                                                                null
                                                                    ? 'Average attendance rate across all active classes in this program'
                                                                    : stat.totalClasses ===
                                                                        0
                                                                      ? 'No classes at this facility yet'
                                                                      : 'No classes have started taking attendance yet'}
                                                            </TooltipContent>
                                                        </Tooltip>
                                                    </TableCell>
                                                )}
                                                <TableCell>
                                                    {(program?.id ?? 0) <
                                                        100_000_000 && (
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={(
                                                                event
                                                            ) => {
                                                                event.stopPropagation();
                                                                handleViewAtFacility(
                                                                    stat.facilityId
                                                                );
                                                            }}
                                                            className="gap-2 text-brand hover:text-brand-dark hover:bg-surface-hover focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                                                        >
                                                            View at Facility
                                                            <ArrowRight className="size-4" />
                                                        </Button>
                                                    )}
                                                </TableCell>
                                            </TableRow>

                                            {isExpanded && (
                                                <TableRow
                                                    key={`${stat.facilityId}-expanded`}
                                                    className="bg-gray-50"
                                                >
                                                    <TableCell
                                                        colSpan={8}
                                                        className="p-0"
                                                    >
                                                        {stat.classes.length >
                                                        0 ? (
                                                            <div className="px-12 py-4">
                                                                <div className="text-sm font-medium text-gray-700 mb-3">
                                                                    Classes at{' '}
                                                                    {
                                                                        stat.facilityName
                                                                    }
                                                                </div>
                                                                <Table>
                                                                    <TableHeader>
                                                                        <TableRow>
                                                                            <TableHead>
                                                                                Class
                                                                                Name
                                                                            </TableHead>
                                                                            <TableHead>
                                                                                Instructor
                                                                            </TableHead>
                                                                            <TableHead>
                                                                                Enrolled
                                                                            </TableHead>
                                                                            <TableHead>
                                                                                Status
                                                                            </TableHead>
                                                                            <TableHead>
                                                                                Schedule
                                                                            </TableHead>
                                                                            <TableHead />
                                                                        </TableRow>
                                                                    </TableHeader>
                                                                    <TableBody>
                                                                        {stat.classes.map(
                                                                            (
                                                                                cls
                                                                            ) => (
                                                                                <TableRow
                                                                                    key={
                                                                                        cls.id
                                                                                    }
                                                                                    className="hover:bg-white"
                                                                                >
                                                                                    <TableCell className="font-medium">
                                                                                        {
                                                                                            cls.class_name
                                                                                        }
                                                                                    </TableCell>
                                                                                    <TableCell className="text-sm text-gray-600">
                                                                                        {getInstructorName(
                                                                                            cls.events
                                                                                        ) ||
                                                                                            '—'}
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <span className="text-sm">
                                                                                            {isCanvasProgram
                                                                                                ? cls.enrolled
                                                                                                : `${cls.enrolled} / ${cls.capacity}`}
                                                                                        </span>
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <Badge
                                                                                            variant="outline"
                                                                                            className={`${classStatusColors[cls.status]} text-xs`}
                                                                                        >
                                                                                            {
                                                                                                cls.status
                                                                                            }
                                                                                        </Badge>
                                                                                    </TableCell>
                                                                                    <TableCell className="text-sm text-gray-600">
                                                                                        <div>
                                                                                            <div>
                                                                                                {cls.schedule
                                                                                                    ? isCanvasProgram
                                                                                                        ? cls.schedule
                                                                                                        : abbreviateScheduleDays(
                                                                                                              cls.schedule
                                                                                                          )
                                                                                                    : '—'}
                                                                                            </div>
                                                                                            {!isCanvasProgram && (
                                                                                                <div className="text-xs text-gray-500">
                                                                                                    {formatDateRange(
                                                                                                        cls.start_dt,
                                                                                                        cls.end_dt
                                                                                                    )}
                                                                                                </div>
                                                                                            )}
                                                                                        </div>
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <Button
                                                                                            variant="ghost"
                                                                                            size="sm"
                                                                                            onClick={(
                                                                                                event
                                                                                            ) => {
                                                                                                event.stopPropagation();
                                                                                                void navigate(
                                                                                                    `/program-classes/${cls.id}/detail`
                                                                                                );
                                                                                            }}
                                                                                            className="gap-2 text-brand hover:text-brand-dark focus-visible:border-[#b3b3b3] focus-visible:ring-[3px] focus-visible:ring-[#b3b3b3]/50 focus-visible:ring-offset-0"
                                                                                        >
                                                                                            View
                                                                                            Class
                                                                                            <ArrowRight className="size-4" />
                                                                                        </Button>
                                                                                    </TableCell>
                                                                                </TableRow>
                                                                            )
                                                                        )}
                                                                    </TableBody>
                                                                </Table>
                                                            </div>
                                                        ) : (
                                                            <div className="px-12 py-8 text-center">
                                                                <p className="text-gray-500 text-sm">
                                                                    No classes
                                                                    for this
                                                                    program at{' '}
                                                                    {
                                                                        stat.facilityName
                                                                    }
                                                                </p>
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            )}
                                        </Fragment>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    )}
                </div>

                <ReactivateDialog
                    open={showReactivateDialog}
                    onOpenChange={setShowReactivateDialog}
                    onConfirm={(isActive) => void handleReactivate(isActive)}
                />

                <ArchiveConfirmDialog
                    open={showArchiveDialog}
                    onOpenChange={setShowArchiveDialog}
                    programName={program.name}
                    facilityCount={facilityList.length}
                    onConfirm={() => void handleProgramStatusChange('Archived')}
                />

                <CannotArchiveDialog
                    open={showCannotArchiveDialog}
                    onOpenChange={(open) => {
                        if (!open) setArchiveBlockingFacilities([]);
                        setShowCannotArchiveDialog(open);
                    }}
                    programName={program.name}
                    facilities={archiveBlockingFacilities}
                />

                <DeleteProgramDialog
                    open={showDeleteDialog}
                    onOpenChange={setShowDeleteDialog}
                    programName={program.name}
                    onConfirm={handleDeleteProgram}
                />

                <EditProgramDialog
                    open={showEditDialog}
                    onOpenChange={setShowEditDialog}
                    program={program}
                />

                {!isCanvasProgram && (canAddCost || canEditCost) && (
                    <ProgramCostFormModal
                        open={showCostDialog}
                        onOpenChange={setShowCostDialog}
                        program={{
                            id: program.id,
                            name: program.name,
                            facilities: facilityList
                        }}
                        fundingTypeLabel={fundingTypeLabel}
                        facilityId={costTarget.facilityId}
                        cost={costTarget.cost}
                        onSaved={() => void mutateCosts()}
                    />
                )}
            </div>
        </div>
    );
}
