import {
    CartesianGrid,
    Line,
    LineChart,
    ReferenceLine,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { BRAND } from '@/lib/brand';
import {
    costAmountSummary,
    costNotices,
    costPeriodLabel,
    formatCostMonth,
    formatPercent,
    formatWholeUsd,
    isCapped,
    percentOf,
    pricingLabel,
    unmeasuredReason,
    unsplitNote
} from '@/lib/programCost';
import {
    CostMonth,
    CostPeriodKind,
    ProgramCostRecord,
    ProgramCostSummary
} from '@/types/cost';
import {
    CostNotices,
    CostTile,
    Money,
    NoCostRecord,
    Percent,
    UtilizationBar
} from './ProgramCostParts';

/** The Cost tab of a program at one facility: its record for the period, or
 * its share of a statewide one. */
export function ProgramCostCards({
    summary,
    failed,
    onAddCost,
    onEditCost,
    onReviewClasses
}: {
    summary?: ProgramCostSummary;
    failed: boolean;
    onAddCost?: () => void;
    onEditCost?: (record: ProgramCostRecord) => void;
    onReviewClasses: (facilityId: number) => void;
}) {
    if (failed) {
        return (
            <Card className="bg-background p-0">
                <CardContent className="p-6 text-sm text-gray-500">
                    Failed to load cost. Please try again.
                </CardContent>
            </Card>
        );
    }
    if (!summary) return <Skeleton className="h-64 w-full rounded-lg" />;
    const { period, records } = summary;
    if (!period) {
        return (
            <Card className="bg-background p-0">
                <CardContent className="p-6">
                    <NoCostRecord onAddCost={onAddCost} atFacility />
                </CardContent>
            </Card>
        );
    }
    return (
        <div className="space-y-4">
            <CostNotices
                notices={costNotices(summary)}
                onAddCost={onAddCost}
                onReviewClasses={onReviewClasses}
            />
            {records.map((record) => (
                <ProgramCostCard
                    key={record.id}
                    period={period}
                    record={record}
                    onEditCost={onEditCost}
                />
            ))}
        </div>
    );
}

function ProgramCostCard({
    period,
    record,
    onEditCost
}: {
    period: CostPeriodKind;
    record: ProgramCostRecord;
    onEditCost?: (record: ProgramCostRecord) => void;
}) {
    const { figures, metrics } = record;
    const statewide = record.facility_id === null;
    const ended = period === 'ended';
    const utilization = figures.average_utilization;
    const unused = figures.unused_spend_cents;
    const spent = ended ? figures.total_cents : figures.cost_to_date_cents;
    const unusedShare = unused === null ? null : percentOf(unused, spent);

    return (
        <Card className="bg-background p-0">
            <CardContent className="p-6 space-y-6">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className="text-brand-dark font-normal">
                                Cost
                            </h3>
                            <Badge variant="outline">
                                {pricingLabel(record.pricing_method)}
                            </Badge>
                            {statewide && (
                                <Badge variant="outline">Statewide</Badge>
                            )}
                        </div>
                        <p className="text-sm text-gray-600 mt-1">
                            {costPeriodLabel(period, [record])}
                        </p>
                    </div>
                    {onEditCost && (
                        <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0 text-brand"
                            onClick={() => onEditCost(record)}
                        >
                            Edit Cost
                        </Button>
                    )}
                </div>

                <section>
                    <p className="text-xs text-gray-500 mb-2">
                        Seat usage this period
                    </p>
                    <div className="grid grid-cols-2 gap-4">
                        <CostTile
                            label="Average utilization over the cost period"
                            value={<Percent value={utilization} />}
                            sub={
                                utilization === null
                                    ? unmeasuredReason(record)
                                    : utilizationNote(record)
                            }
                        >
                            {utilization !== null && (
                                <div className="mt-2">
                                    <UtilizationBar value={utilization} />
                                </div>
                            )}
                        </CostTile>
                        <CostTile
                            label={
                                ended ? 'Unused spend' : 'Unused spend so far'
                            }
                            value={<Money cents={unused} />}
                            sub={
                                figures.unsplit > 0
                                    ? unsplitNote(period)
                                    : unused === null
                                      ? 'Needs utilization'
                                      : unusedShare === null
                                        ? ended
                                            ? 'Over the full cost period'
                                            : 'Prorated to date'
                                        : ended
                                          ? `${unusedShare}% of total cost`
                                          : `${unusedShare}% of the ${formatWholeUsd(spent)} in seat cost to date`
                            }
                        />
                    </div>
                    {metrics.months && utilization !== null && (
                        <UtilizationTrend
                            months={metrics.months}
                            average={metrics.average_utilization ?? utilization}
                        />
                    )}
                </section>

                <section>
                    <p className="text-xs text-gray-500 mb-2">
                        Cost per outcome
                    </p>
                    <div className="grid grid-cols-3 gap-4">
                        <CostTile
                            label="Total cost"
                            value={
                                <Money
                                    cents={
                                        figures.unsplit > 0
                                            ? null
                                            : figures.total_cents
                                    }
                                />
                            }
                            sub={
                                figures.unsplit > 0
                                    ? `${formatWholeUsd(record.total_cents)} statewide. ${unsplitNote(period)}`
                                    : statewide
                                      ? `Share of ${formatWholeUsd(record.total_cents)} statewide`
                                      : costAmountSummary(record)
                            }
                        />
                        <CostTile
                            label="Per participant served"
                            value={
                                <Money
                                    cents={figures.cost_per_participant_cents}
                                />
                            }
                            sub={count(
                                figures.participants,
                                'resident',
                                'No participants yet'
                            )}
                        />
                        <CostTile
                            label="Per completion"
                            value={
                                <Money
                                    cents={figures.cost_per_completion_cents}
                                />
                            }
                            sub={count(
                                figures.completions,
                                'completion',
                                'No completions yet'
                            )}
                        />
                    </div>
                </section>
            </CardContent>
        </Card>
    );
}

function count(n: number, noun: string, none: string): string {
    return n === 0 ? none : `${n} ${noun}${n === 1 ? '' : 's'}`;
}

// What the average is over, and when it hit the cap: a record's utilization
// never shows above 100%, even when more residents than seats used it.
function utilizationNote(record: ProgramCostRecord): string {
    if (isCapped(record)) return 'Capped at 100%';
    return record.facility_id === null
        ? 'Seat-days filled ÷ seat-days paid for, across every facility'
        : 'Seat-days filled ÷ seat-days paid for';
}

function UtilizationTrend({
    months,
    average
}: {
    months: CostMonth[];
    average: number;
}) {
    const withYear = new Set(months.map((m) => m.month.slice(0, 4))).size > 1;
    const data = months.map((m) => ({
        month: formatCostMonth(m.month, withYear),
        label: formatCostMonth(m.month, true),
        utilization:
            m.average_utilization === null
                ? null
                : Math.round(m.average_utilization)
    }));

    return (
        <div className="mt-4">
            <div className="flex flex-wrap gap-4 text-xs text-gray-600 mb-2">
                <span className="flex items-center gap-1.5">
                    <span
                        className="inline-block w-3.5 h-0.5"
                        style={{ backgroundColor: BRAND }}
                    />
                    Monthly average
                </span>
                <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3.5 border-t-2 border-dashed border-gray-400" />
                    Period average, {formatPercent(average)}
                </span>
            </div>
            <ResponsiveContainer width="100%" height={180}>
                <LineChart data={data}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis
                        dataKey="month"
                        tick={{ fontSize: 12, fill: '#6B7280' }}
                        tickLine={{ stroke: '#E5E7EB' }}
                    />
                    <YAxis
                        tick={{ fontSize: 12, fill: '#6B7280' }}
                        tickLine={{ stroke: '#E5E7EB' }}
                        domain={[0, 100]}
                        tickFormatter={(value: number) => `${value}%`}
                    />
                    <Tooltip
                        contentStyle={{
                            backgroundColor: '#fff',
                            border: '1px solid #E5E7EB',
                            borderRadius: '6px',
                            fontSize: '12px'
                        }}
                        labelFormatter={(_, payload) =>
                            (payload?.[0]?.payload as { label?: string })
                                ?.label ?? ''
                        }
                        formatter={(value: number) => [
                            `${value}%`,
                            'Monthly average'
                        ]}
                    />
                    <ReferenceLine
                        y={average}
                        stroke="#9CA3AF"
                        strokeDasharray="5 4"
                    />
                    <Line
                        type="monotone"
                        dataKey="utilization"
                        stroke={BRAND}
                        strokeWidth={2}
                        dot={{ fill: BRAND, r: 4 }}
                        isAnimationActive={false}
                    />
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
}
