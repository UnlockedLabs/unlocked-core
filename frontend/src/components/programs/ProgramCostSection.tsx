import { Skeleton } from '@/components/ui/skeleton';
import {
    costNotices,
    costPeriodLabel,
    figuresReason,
    isCapped,
    percentOf
} from '@/lib/programCost';
import { CostFigures, ProgramCostSummary } from '@/types/cost';
import {
    CostNotices,
    CostTile,
    Money,
    NoCostRecord,
    Percent
} from './ProgramCostParts';

/** The Cost section of the Statewide Program View: the period's records added
 * up, under the KPI row. */
export function ProgramCostSection({
    summary,
    failed,
    fundingTypeLabel,
    onAddCost,
    onReviewClasses
}: {
    summary?: ProgramCostSummary;
    failed: boolean;
    fundingTypeLabel: string;
    onAddCost?: () => void;
    onReviewClasses: (facilityId: number) => void;
}) {
    const funding = fundingTypeLabel
        ? `Funding type: ${fundingTypeLabel}, from the program.`
        : '';
    const period =
        summary?.period && costPeriodLabel(summary.period, summary.records);

    return (
        <div className="card-block p-6 mb-8">
            <div className="flex items-baseline justify-between gap-4 flex-wrap mb-4">
                <h2 className="text-brand-dark">Cost</h2>
                <p className="text-xs text-gray-500">
                    {[funding, period].filter(Boolean).join(' ')}
                </p>
            </div>
            {failed ? (
                <p className="text-sm text-gray-500">
                    Failed to load cost. Please try again.
                </p>
            ) : !summary ? (
                <Skeleton className="h-24 w-full" />
            ) : !summary.period || !summary.totals ? (
                <NoCostRecord onAddCost={onAddCost} />
            ) : (
                <CostTotals
                    summary={summary}
                    totals={summary.totals}
                    onAddCost={onAddCost}
                    onReviewClasses={onReviewClasses}
                />
            )}
        </div>
    );
}

function CostTotals({
    summary,
    totals,
    onAddCost,
    onReviewClasses
}: {
    summary: ProgramCostSummary;
    totals: CostFigures;
    onAddCost?: () => void;
    onReviewClasses: (facilityId: number) => void;
}) {
    const { records, period } = summary;
    const ended = period === 'ended';
    const unusedShare =
        totals.unused_spend_cents === null
            ? null
            : percentOf(totals.unused_spend_cents, totals.total_cents);
    const completions = totals.completions;

    return (
        <div className="space-y-4">
            <CostNotices
                notices={costNotices(summary)}
                onAddCost={onAddCost}
                onReviewClasses={onReviewClasses}
            />
            <div className="grid grid-cols-4 gap-4">
                <CostTile
                    label="Total cost"
                    value={<Money cents={totals.total_cents} />}
                    sub={`${summary.facilities_with_costs} of ${summary.facilities.length} facilities ${summary.facilities_with_costs === 1 ? 'has' : 'have'} costs`}
                />
                <CostTile
                    label="Average utilization"
                    value={<Percent value={totals.average_utilization} />}
                    sub={
                        totals.average_utilization === null
                            ? figuresReason(records)
                            : records.some(isCapped)
                              ? 'Capped at 100%'
                              : ended
                                ? 'Over the full cost period'
                                : 'Over the cost period'
                    }
                />
                <CostTile
                    label={ended ? 'Unused spend' : 'Unused spend so far'}
                    value={<Money cents={totals.unused_spend_cents} />}
                    sub={
                        totals.unused_spend_cents === null
                            ? 'Needs utilization'
                            : !ended
                              ? 'Prorated to date'
                              : // Unmeasured records' cost would dilute the share.
                                unusedShare === null || totals.unmeasured > 0
                                ? 'Over the full cost period'
                                : `${unusedShare}% of total cost`
                    }
                />
                <CostTile
                    label="Cost per completion"
                    value={<Money cents={totals.cost_per_completion_cents} />}
                    sub={
                        completions === 0
                            ? 'No completions yet'
                            : `${completions} ${completions === 1 ? 'completion' : 'completions'}`
                    }
                />
            </div>
            {totals.unmeasured > 0 && totals.average_utilization !== null && (
                <p className="text-xs text-gray-500">
                    Average utilization and unused spend leave out{' '}
                    {totals.unmeasured}{' '}
                    {totals.unmeasured === 1 ? 'record' : 'records'} that
                    can&apos;t be measured yet. Their cost is still in the
                    total.
                </p>
            )}
        </div>
    );
}
