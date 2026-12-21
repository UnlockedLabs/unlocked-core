import { Fragment, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/components/ui/table';
import { NoDataDash } from '@/components/shared';
import {
    costRecordDetail,
    formatPercent,
    pricingLabel,
    isCapped,
    unmeasuredReason,
    unsplitNote
} from '@/lib/programCost';
import {
    CostFacilityFigures,
    CostFigures,
    CostPeriodKind,
    ProgramCostRecord,
    ProgramCostSummary
} from '@/types/cost';
import { Money, UtilizationBar } from './ProgramCostParts';

/** The Cost tab of Performance by Facility: each facility's cost for the
 * period, with a row that opens to its cost record. */
export function ProgramCostFacilityTable({
    summary,
    onAddCost,
    onEditCost
}: {
    summary: ProgramCostSummary;
    onAddCost?: (facilityId: number) => void;
    onEditCost?: (record: ProgramCostRecord) => void;
}) {
    const [expanded, setExpanded] = useState<Record<number, boolean>>({});
    const toggle = (facilityId: number) =>
        setExpanded((prev) => ({ ...prev, [facilityId]: !prev[facilityId] }));

    return (
        <>
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead className="w-12" />
                        <TableHead>Facility</TableHead>
                        <TableHead>Cost</TableHead>
                        <TableHead>Avg utilization, period</TableHead>
                        <TableHead>Unused spend</TableHead>
                        <TableHead>Per completion</TableHead>
                        <TableHead className="w-32" />
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {summary.facilities.map((facility) => {
                        const record = summary.records.find(
                            (r) => r.id === facility.cost_id
                        );
                        if (!record || !facility.figures) {
                            return (
                                <NoRecordRow
                                    key={facility.facility_id}
                                    facility={facility}
                                    hasPeriod={summary.period !== null}
                                    onAddCost={onAddCost}
                                />
                            );
                        }
                        const isExpanded = !!expanded[facility.facility_id];
                        return (
                            <Fragment key={facility.facility_id}>
                                <FacilityCostRow
                                    facility={facility}
                                    figures={facility.figures}
                                    period={summary.period}
                                    record={record}
                                    expanded={isExpanded}
                                    onToggle={() =>
                                        toggle(facility.facility_id)
                                    }
                                />
                                {isExpanded && (
                                    <TableRow className="bg-gray-50 hover:bg-gray-50">
                                        <TableCell />
                                        <TableCell
                                            colSpan={6}
                                            className="whitespace-normal"
                                        >
                                            <div className="flex items-center justify-between gap-4 text-sm text-gray-600">
                                                <span>
                                                    {costRecordDetail(record)}
                                                </span>
                                                {onEditCost && (
                                                    <Button
                                                        variant="link"
                                                        size="sm"
                                                        className="h-auto p-0 text-brand shrink-0"
                                                        aria-label={`Edit cost for ${facility.facility_name}`}
                                                        onClick={() =>
                                                            onEditCost(record)
                                                        }
                                                    >
                                                        Edit Cost
                                                    </Button>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                )}
                            </Fragment>
                        );
                    })}
                </TableBody>
            </Table>
            <p className="text-xs text-gray-500 px-6 py-4">
                Select a facility row to see its cost record. Totals above
                include only facilities with a cost record.
            </p>
        </>
    );
}

function NoRecordRow({
    facility,
    hasPeriod,
    onAddCost
}: {
    facility: CostFacilityFigures;
    hasPeriod: boolean;
    onAddCost?: (facilityId: number) => void;
}) {
    return (
        <TableRow>
            <TableCell />
            <TableCell>
                <div className="font-medium text-brand-dark">
                    {facility.facility_name}
                </div>
            </TableCell>
            <TableCell colSpan={4} className="text-sm text-gray-500">
                {hasPeriod
                    ? 'No cost record for this period'
                    : 'No cost record'}
            </TableCell>
            <TableCell>
                {onAddCost && (
                    <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0 text-brand"
                        aria-label={`Add cost for ${facility.facility_name}`}
                        onClick={() => onAddCost(facility.facility_id)}
                    >
                        Add Cost
                    </Button>
                )}
            </TableCell>
        </TableRow>
    );
}

function FacilityCostRow({
    facility,
    figures,
    period,
    record,
    expanded,
    onToggle
}: {
    facility: CostFacilityFigures;
    figures: CostFigures;
    period: CostPeriodKind | null;
    record: ProgramCostRecord;
    expanded: boolean;
    onToggle: () => void;
}) {
    const statewide = record.facility_id === null;
    const utilization = figures.average_utilization;
    return (
        <TableRow
            className="hover:bg-gray-50 cursor-pointer"
            onClick={onToggle}
        >
            <TableCell>
                <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Hide' : 'Show'} the cost record for ${facility.facility_name}`}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggle();
                    }}
                >
                    {expanded ? (
                        <ChevronUp className="size-4 text-gray-600" />
                    ) : (
                        <ChevronDown className="size-4 text-gray-600" />
                    )}
                </Button>
            </TableCell>
            <TableCell>
                <div className="font-medium text-brand-dark">
                    {facility.facility_name}
                </div>
            </TableCell>
            <TableCell>
                {figures.unsplit > 0 ? (
                    <>
                        <NoDataDash />
                        <div className="text-xs text-gray-500">
                            {unsplitNote(period)}
                        </div>
                    </>
                ) : (
                    <>
                        <Money cents={figures.total_cents} />
                        <div className="text-xs text-gray-500">
                            {pricingLabel(record.pricing_method)}
                            {statewide && ', statewide share'}
                        </div>
                    </>
                )}
            </TableCell>
            <TableCell>
                {utilization === null ? (
                    <>
                        <NoDataDash />
                        <div className="text-xs text-gray-500">
                            {unmeasuredReason(record)}
                        </div>
                    </>
                ) : (
                    <>
                        <div className="flex items-center gap-2">
                            <div className="flex-1">
                                <UtilizationBar value={utilization} />
                            </div>
                            <span className="text-sm text-gray-600 w-12">
                                {formatPercent(utilization)}
                            </span>
                        </div>
                        {isCapped(record) ? (
                            <div className="text-xs text-gray-500">
                                Capped at 100%
                            </div>
                        ) : (
                            statewide && (
                                <div className="text-xs text-gray-500">
                                    All facilities on the statewide record
                                </div>
                            )
                        )}
                    </>
                )}
            </TableCell>
            <TableCell>
                <Money cents={figures.unused_spend_cents} />
            </TableCell>
            <TableCell>
                <Money cents={figures.cost_per_completion_cents} />
            </TableCell>
            <TableCell />
        </TableRow>
    );
}
