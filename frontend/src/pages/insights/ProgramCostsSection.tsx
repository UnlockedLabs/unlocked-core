import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import useSWR from 'swr';
import { ChevronDown, ChevronUp, DollarSign, TrendingDown } from 'lucide-react';
import { ServerResponseOne } from '@/types';
import { CostFigures, CostProgram, ProgramCostComparison } from '@/types/cost';
import { Badge } from '@/components/ui/badge';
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
import { Money, UtilizationBar } from '@/components/programs/ProgramCostParts';
import {
    CostSortKey,
    SortDirection,
    allUnsplit,
    formatPercent,
    formatWholeUsd,
    pricingLabel,
    sortByCost,
    unsplitNote
} from '@/lib/programCost';
import {
    ANALYTICS_EVENTS,
    captureEvent,
    programFacilityProps
} from '@/lib/events';
import { MetricCard } from './MetricCard';
import { SectionError, UpdatingBadge } from './ProgramMatrixTable';

type Grouping = 'program' | 'funding_type';

interface CostRow {
    key: string;
    name: string;
    detail: string;
    href?: string;
    figures: CostFigures;
}

const COLUMNS: { key: CostSortKey; label: string; describe: string }[] = [
    { key: 'total', label: 'Total cost', describe: 'total cost' },
    {
        key: 'utilization',
        label: 'Avg utilization, period',
        describe: 'average utilization'
    },
    { key: 'unused', label: 'Unused spend', describe: 'unused spend' },
    {
        key: 'per_completion',
        label: 'Per completion',
        describe: 'cost per completion'
    }
];

const formatEnum = (value: string) => value.replace(/_/g, ' ');

/** A program's page, at facilityId when the section shows one facility, so it
 * opens the same scope as the figures. */
function programPath(programId: number, facilityId: string | null): string {
    return `/programs/${programId}${facilityId ? `?facility_id=${facilityId}` : ''}`;
}

function programRows(
    comparison: ProgramCostComparison,
    canOpenPrograms: boolean,
    facilityId: string | null
): CostRow[] {
    return comparison.programs.map((p) => {
        const pricing = p.pricing_methods.map(pricingLabel).join(' and ');
        const scope = p.statewide ? ', statewide' : '';
        return {
            key: String(p.program_id),
            name: p.program_name,
            detail: `${pricing}${scope}, ${formatEnum(p.funding_type)}`,
            href: canOpenPrograms
                ? programPath(p.program_id, facilityId)
                : undefined,
            figures: p.figures
        };
    });
}

function fundingTypeRows(comparison: ProgramCostComparison): CostRow[] {
    return comparison.funding_types.map((f) => ({
        key: f.funding_type,
        name: formatEnum(f.funding_type),
        detail: `${f.programs} ${f.programs === 1 ? 'program' : 'programs'}`,
        figures: f.figures
    }));
}

/** Program costs on the Program Tracking Insights page: each program's cost
 * over its current cost period, so it doesn't follow the date range. At one
 * facility, statewide records count that facility's share. */
export function ProgramCostsSection({
    selectedFacility,
    scopeLabel,
    canOpenPrograms,
    canAddCost
}: {
    selectedFacility: string;
    scopeLabel: string;
    canOpenPrograms: boolean;
    canAddCost: boolean;
}) {
    const [grouping, setGrouping] = useState<Grouping>('program');
    const [sortKey, setSortKey] = useState<CostSortKey>('unused');
    const [direction, setDirection] = useState<SortDirection>('desc');
    const atFacility = selectedFacility !== '' && selectedFacility !== 'all';
    const facilityId = atFacility ? selectedFacility : null;
    // Once for each scope the section shows.
    useEffect(() => {
        captureEvent(ANALYTICS_EVENTS.ProgramCostViewOpened, {
            view: 'insights',
            ...programFacilityProps(facilityId ? Number(facilityId) : null)
        });
    }, [facilityId]);
    const {
        data: resp,
        error,
        isValidating
    } = useSWR<ServerResponseOne<ProgramCostComparison>, Error>(
        `/api/programs/cost-comparison${atFacility ? `?facility_id=${selectedFacility}` : ''}`
    );

    if (error) return <SectionError label="program costs" />;
    const comparison = resp?.data;
    if (!comparison) return null;

    const rows = sortByCost(
        grouping === 'program'
            ? programRows(comparison, canOpenPrograms, facilityId)
            : fundingTypeRows(comparison),
        sortKey,
        direction,
        (r) => r.figures,
        (r) => r.name
    );
    const { totals, without_cost: withoutCost } = comparison;
    const hasCosts = comparison.programs.length > 0;
    const programCount = comparison.programs.length + withoutCost.length;
    const sortedBy = COLUMNS.find((c) => c.key === sortKey)?.describe ?? '';

    function sortBy(key: CostSortKey) {
        const next = key === sortKey && direction === 'desc' ? 'asc' : 'desc';
        setSortKey(key);
        setDirection(next);
        captureEvent(ANALYTICS_EVENTS.ProgramCostInsightsSorted, {
            column: key,
            direction: next
        });
    }

    function groupBy(next: Grouping) {
        if (next === grouping) return;
        setGrouping(next);
        captureEvent(ANALYTICS_EVENTS.ProgramCostInsightsGrouped, {
            grouping: next
        });
    }

    return (
        <div
            className={`bg-card rounded-lg border border-border overflow-hidden transition-opacity ${isValidating ? 'opacity-60' : ''}`}
        >
            <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3">
                        <h2 className="text-brand-dark dark:text-white text-lg font-medium">
                            Program Costs
                        </h2>
                        <Badge
                            variant="outline"
                            title="Each program's cost period that covers today. This section is not affected by the date range filter above"
                        >
                            Current cost periods
                        </Badge>
                        <UpdatingBadge show={isValidating} />
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">
                        {scopeLabel}
                        {atFacility &&
                            comparison.programs.some((p) => p.statewide) &&
                            '. Statewide records count this facility’s share'}
                    </p>
                </div>
                {hasCosts && (
                    <div className="flex gap-2 shrink-0">
                        <Button
                            variant={
                                grouping === 'program' ? 'brand' : 'outline'
                            }
                            size="sm"
                            aria-pressed={grouping === 'program'}
                            onClick={() => groupBy('program')}
                        >
                            By program
                        </Button>
                        <Button
                            variant={
                                grouping === 'funding_type'
                                    ? 'brand'
                                    : 'outline'
                            }
                            size="sm"
                            aria-pressed={grouping === 'funding_type'}
                            onClick={() => groupBy('funding_type')}
                        >
                            By funding type
                        </Button>
                    </div>
                )}
            </div>

            {hasCosts ? (
                <>
                    <div className="flex flex-col sm:flex-row gap-4 px-6 pb-4">
                        <MetricCard
                            icon={DollarSign}
                            value={
                                allUnsplit(totals)
                                    ? '—'
                                    : formatWholeUsd(totals.total_cents)
                            }
                            label="Total program spend"
                            sub={`${comparison.programs.length} of ${programCount} programs ${comparison.programs.length === 1 ? 'has' : 'have'} costs`}
                        />
                        <MetricCard
                            icon={TrendingDown}
                            value={
                                totals.unused_spend_cents === null
                                    ? '—'
                                    : formatWholeUsd(totals.unused_spend_cents)
                            }
                            label="Unused spend so far"
                            sub={
                                totals.unused_spend_cents !== null
                                    ? 'Prorated to date'
                                    : allUnsplit(totals)
                                      ? unsplitNote('current')
                                      : 'Needs utilization'
                            }
                        />
                    </div>

                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="pl-6">
                                    {grouping === 'program'
                                        ? 'Program'
                                        : 'Funding type'}
                                </TableHead>
                                {COLUMNS.map((c, i) => (
                                    <TableHead
                                        key={c.key}
                                        className={
                                            i === COLUMNS.length - 1
                                                ? 'pr-6'
                                                : ''
                                        }
                                        aria-sort={
                                            c.key === sortKey
                                                ? direction === 'asc'
                                                    ? 'ascending'
                                                    : 'descending'
                                                : undefined
                                        }
                                    >
                                        <button
                                            type="button"
                                            className="flex items-center gap-1 hover:text-foreground"
                                            onClick={() => sortBy(c.key)}
                                        >
                                            {c.label}
                                            {c.key === sortKey &&
                                                (direction === 'asc' ? (
                                                    <ChevronUp className="size-4" />
                                                ) : (
                                                    <ChevronDown className="size-4" />
                                                ))}
                                        </button>
                                    </TableHead>
                                ))}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((row) => (
                                <TableRow key={row.key}>
                                    <TableCell className="pl-6">
                                        {row.href ? (
                                            <Link
                                                to={row.href}
                                                className="font-medium text-brand-dark dark:text-white hover:underline"
                                            >
                                                {row.name}
                                            </Link>
                                        ) : (
                                            <span className="font-medium text-brand-dark dark:text-white">
                                                {row.name}
                                            </span>
                                        )}
                                        <div className="text-xs text-muted-foreground">
                                            {row.detail}
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        {allUnsplit(row.figures) ? (
                                            <>
                                                <NoDataDash />
                                                <div className="text-xs text-muted-foreground">
                                                    {unsplitNote('current')}
                                                </div>
                                            </>
                                        ) : (
                                            <Money
                                                cents={row.figures.total_cents}
                                            />
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        <UtilizationCell
                                            figures={row.figures}
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <Money
                                            cents={
                                                row.figures.unused_spend_cents
                                            }
                                        />
                                    </TableCell>
                                    <TableCell className="pr-6">
                                        <Money
                                            cents={
                                                row.figures
                                                    .cost_per_completion_cents
                                            }
                                        />
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    <WithoutCost
                        programs={withoutCost}
                        grouping={grouping}
                        canOpenPrograms={canOpenPrograms}
                        canAddCost={canAddCost}
                        facilityId={facilityId}
                    />
                    <p className="text-xs text-muted-foreground px-6 py-4">
                        Sorted by {sortedBy},{' '}
                        {direction === 'desc'
                            ? 'highest first'
                            : 'lowest first'}
                        . Select a column to re-sort.
                        {totals.unmeasured > 0 &&
                            ` Utilization and unused spend leave out ${totals.unmeasured} ${totals.unmeasured === 1 ? 'record' : 'records'} that can't be measured yet, such as one with no classes running.`}
                        {totals.unsplit > 0 &&
                            ` Spend leaves out ${totals.unsplit} statewide ${totals.unsplit === 1 ? 'record' : 'records'} not split yet, since no seat has been used.`}
                    </p>
                </>
            ) : (
                <div className="pb-4">
                    <p className="text-sm text-muted-foreground px-6 pb-4">
                        No program has a current cost record.
                    </p>
                    <WithoutCost
                        programs={withoutCost}
                        grouping="program"
                        canOpenPrograms={canOpenPrograms}
                        canAddCost={canAddCost}
                        facilityId={facilityId}
                    />
                </div>
            )}
        </div>
    );
}

function UtilizationCell({ figures }: { figures: CostFigures }) {
    const value = figures.average_utilization;
    if (value === null) {
        return (
            <>
                <NoDataDash />
                <div className="text-xs text-muted-foreground">
                    Not measured yet
                </div>
            </>
        );
    }
    return (
        <div className="flex items-center gap-2 min-w-32">
            <div className="flex-1">
                <UtilizationBar value={value} />
            </div>
            <span className="text-sm w-10">{formatPercent(value)}</span>
        </div>
    );
}

// Programs with no cost record for today are listed apart, never ranked as
// costing nothing.
function WithoutCost({
    programs,
    grouping,
    canOpenPrograms,
    canAddCost,
    facilityId
}: {
    programs: CostProgram[];
    grouping: Grouping;
    canOpenPrograms: boolean;
    canAddCost: boolean;
    facilityId: string | null;
}) {
    if (programs.length === 0) return null;
    if (grouping === 'funding_type') {
        return (
            <p className="text-sm text-muted-foreground px-6 pt-4">
                {programs.length}{' '}
                {programs.length === 1
                    ? 'program has no current cost record and isn’t'
                    : 'programs have no current cost record and aren’t'}{' '}
                included.
            </p>
        );
    }
    return (
        <div className="border-t border-border px-6 pt-4">
            <p className="text-sm font-medium text-brand-dark dark:text-white mb-2">
                No current cost record
            </p>
            <ul className="space-y-1">
                {programs.map((p) => (
                    <li key={p.program_id} className="text-sm">
                        {canOpenPrograms ? (
                            <Link
                                to={programPath(p.program_id, facilityId)}
                                className="text-brand-dark dark:text-white hover:underline"
                            >
                                {p.program_name}
                            </Link>
                        ) : (
                            <span className="text-brand-dark dark:text-white">
                                {p.program_name}
                            </span>
                        )}
                        {canAddCost && (
                            <span className="text-muted-foreground">
                                {' '}
                                — add one to include it here
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}
