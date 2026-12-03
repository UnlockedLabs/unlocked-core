import { ReactNode, useState } from 'react';
import useSWR, { SWRConfig } from 'swr';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger
} from '@/components/ui/tooltip';
import { useAuth, canSwitchFacility } from '@/auth/useAuth';
import { Facility, InsightsRangeKey, ServerResponseMany } from '@/types';
import {
    InsightsDateParams,
    RANGE_OPTIONS,
    RANGE_LABELS,
    rangeToParams
} from './insightsRange';

const EXPORT_COMING = 'Export is coming in a future release';

// What each Insights page's content gets from the shared filters.
export interface InsightsScope {
    dateParams: InsightsDateParams;
    selectedFacility: string;
    canSwitch: boolean;
    rangeLabel: string;
    scopeLabel: string;
}

interface InsightsShellProps {
    title: string;
    subtitle: string;
    // Shown under the header, above the filters, so it's seen without scrolling.
    links?: ReactNode;
    children: (scope: InsightsScope) => ReactNode;
}

// The header, date range and facility filter shared by Platform, Program
// Tracking and Knowledge Center Insights. Each page keeps its own filter state.
export default function InsightsShell({
    title,
    subtitle,
    links,
    children
}: InsightsShellProps) {
    const { user } = useAuth();
    const canSwitch = user ? canSwitchFacility(user) : false;

    const [activeRange, setActiveRange] = useState<InsightsRangeKey>('30D');
    const [customFrom, setCustomFrom] = useState('');
    const [customTo, setCustomTo] = useState('');
    const [selectedFacility, setSelectedFacility] = useState(
        canSwitch ? 'all' : ''
    );

    const { data: facilitiesResp } = useSWR<ServerResponseMany<Facility>>(
        canSwitch ? '/api/facilities' : null
    );

    const dateParams = rangeToParams(activeRange, customFrom, customTo);

    const facilityLabel =
        selectedFacility === 'all'
            ? 'All Facilities'
            : (facilitiesResp?.data?.find(
                  (f) => String(f.id) === selectedFacility
              )?.name ?? 'Selected facility');

    // What a section should call its scope in place of a hardcoded "Statewide":
    // the actual facility name once one is selected, not just whoever can switch.
    const scopeLabel = canSwitch ? facilityLabel : 'Your facility';
    const rangeLabel = `${RANGE_LABELS[activeRange]} · ${scopeLabel}`;

    return (
        <div className="max-w-7xl mx-auto px-6 py-8">
            <div>
                <div className="mb-8">
                    <div className="flex items-center justify-between">
                        <div>
                            <h1 className="text-brand-dark dark:text-white">
                                {title}
                            </h1>
                            <p className="text-gray-600 dark:text-gray-400 mt-1">
                                {subtitle}
                            </p>
                        </div>
                        {/* A disabled button gets no pointer events (the
                            shared Button sets disabled:pointer-events-none),
                            so the tooltip hangs off a focusable wrapper. */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span
                                    tabIndex={0}
                                    aria-label={`Export Report: ${EXPORT_COMING}`}
                                    className="inline-flex cursor-not-allowed rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                                >
                                    <Button
                                        disabled
                                        tabIndex={-1}
                                        className="gap-2 bg-brand hover:bg-brand-dark"
                                    >
                                        <ArrowDownTrayIcon className="size-4" />
                                        Export Report
                                    </Button>
                                </span>
                            </TooltipTrigger>
                            <TooltipContent className="bg-gray-900 text-white">
                                {EXPORT_COMING}
                            </TooltipContent>
                        </Tooltip>
                    </div>
                    {links && (
                        <div className="mt-4 space-y-1 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm dark:border-border dark:bg-muted">
                            {links}
                        </div>
                    )}
                </div>

                <div className="bg-card rounded-lg border border-gray-200 dark:border-border p-4 mb-6">
                    <div className="flex items-center gap-3 flex-wrap">
                        <div className="flex items-center gap-1 bg-gray-100 dark:bg-muted rounded-lg p-1">
                            {RANGE_OPTIONS.map((range) => (
                                <button
                                    key={range}
                                    onClick={() => setActiveRange(range)}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                                        activeRange === range
                                            ? 'bg-white dark:bg-card shadow-sm text-brand-dark dark:text-white'
                                            : 'text-gray-500 dark:text-gray-400 hover:text-brand-dark dark:hover:text-white'
                                    }`}
                                >
                                    {range}
                                </button>
                            ))}
                        </div>

                        {activeRange === 'Custom' && (
                            <>
                                <input
                                    type="date"
                                    value={customFrom}
                                    onChange={(e) =>
                                        setCustomFrom(e.target.value)
                                    }
                                    className="h-9 text-sm border border-border rounded-md px-3 bg-card text-foreground outline-none focus:ring-2 focus:ring-brand"
                                />
                                <span className="text-muted-foreground text-sm">
                                    to
                                </span>
                                <input
                                    type="date"
                                    value={customTo}
                                    onChange={(e) =>
                                        setCustomTo(e.target.value)
                                    }
                                    className="h-9 text-sm border border-border rounded-md px-3 bg-card text-foreground outline-none focus:ring-2 focus:ring-brand"
                                />
                            </>
                        )}

                        {canSwitch && (
                            <Select
                                value={selectedFacility}
                                onValueChange={setSelectedFacility}
                            >
                                <SelectTrigger className="w-48 h-9 text-sm">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">
                                        All Facilities
                                    </SelectItem>
                                    {facilitiesResp?.data?.map((facility) => (
                                        <SelectItem
                                            key={facility.id}
                                            value={String(facility.id)}
                                        >
                                            {facility.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                </div>

                <SWRConfig value={{ keepPreviousData: true }}>
                    {children({
                        dateParams,
                        selectedFacility,
                        canSwitch,
                        rangeLabel,
                        scopeLabel
                    })}
                </SWRConfig>
            </div>
        </div>
    );
}
