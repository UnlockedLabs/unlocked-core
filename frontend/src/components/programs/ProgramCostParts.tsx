import { ReactNode } from 'react';
import { DollarSign } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { NoDataDash, TonedPanel } from '@/components/shared';
import { CostNotice, formatPercent, formatWholeUsd } from '@/lib/programCost';

// Pieces shared by the program cost views (EN-345). A figure that can't be
// worked out shows a dash and says why, never a zero.

export function CostTile({
    label,
    value,
    sub,
    children
}: {
    label: string;
    value: ReactNode;
    sub?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <div className="bg-surface-hover rounded-lg p-4">
            <p className="text-sm text-gray-600 mb-1">{label}</p>
            <p className="text-2xl text-brand-dark">{value}</p>
            {children}
            {sub && <p className="text-xs text-gray-500 mt-1">{sub}</p>}
        </div>
    );
}

export function Money({ cents }: { cents: number | null }) {
    return cents === null ? <NoDataDash /> : <>{formatWholeUsd(cents)}</>;
}

export function Percent({ value }: { value: number | null }) {
    return value === null ? <NoDataDash /> : <>{formatPercent(value)}</>;
}

export function UtilizationBar({ value }: { value: number }) {
    return (
        <Progress
            value={Math.min(value, 100)}
            className="h-2"
            indicatorClassName="bg-brand"
        />
    );
}

/** The banners for what a view can't show. An action appears only when its
 * handler is given. */
export function CostNotices({
    notices,
    onReviewClasses,
    onAddCost
}: {
    notices: CostNotice[];
    onReviewClasses?: (facilityId: number) => void;
    onAddCost?: () => void;
}) {
    if (notices.length === 0) return null;
    return (
        <div className="space-y-2">
            {notices.map(({ key, text, action }) => {
                const facilityId = action?.facilityId ?? null;
                const onClick =
                    facilityId === null
                        ? onAddCost
                        : onReviewClasses &&
                          (() => onReviewClasses(facilityId));
                return (
                    <TonedPanel
                        key={key}
                        tone="amber"
                        className="py-2.5 flex items-center justify-between gap-3 text-sm text-gray-700"
                    >
                        <span>{text}</span>
                        {action && onClick && (
                            <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0 text-brand shrink-0"
                                onClick={onClick}
                            >
                                {action.label}
                            </Button>
                        )}
                    </TonedPanel>
                );
            })}
        </div>
    );
}

/** No cost record: says so, with no zeros, and offers to add one. */
export function NoCostRecord({
    onAddCost,
    atFacility = false
}: {
    onAddCost?: () => void;
    atFacility?: boolean;
}) {
    return (
        <div className="bg-surface-hover rounded-lg p-6 text-center">
            <p className="text-sm font-medium text-brand-dark">
                {atFacility
                    ? 'No cost recorded for this program at this facility yet'
                    : 'No cost recorded for this program yet'}
            </p>
            <p className="text-sm text-gray-600 mt-1">
                {onAddCost
                    ? 'Add what the program costs to see utilization and cost per completion.'
                    : 'Utilization and cost per completion show here once a cost is added.'}
            </p>
            {onAddCost && (
                <Button variant="brand" className="mt-4" onClick={onAddCost}>
                    <DollarSign className="size-4" />
                    Add Cost
                </Button>
            )}
        </div>
    );
}
