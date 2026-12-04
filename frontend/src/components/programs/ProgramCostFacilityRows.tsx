import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ProgramCostField } from '@/components/programs/ProgramCostField';
import {
    CostValues,
    FacilityRow,
    RowStatus,
    fillAll,
    formatUsd,
    rowTotalCents
} from '@/lib/programCost';
import { PricingMethod } from '@/types/cost';

const GRID =
    'grid grid-cols-[28px_1fr_84px_96px_96px] items-center gap-2 px-0.5 py-1';

interface ProgramCostFacilityRowsProps {
    rows: FacilityRow[];
    method: PricingMethod;
    /** Locks every input while a save is in flight. */
    disabled: boolean;
    /** False once some records are saved, so fill-all can't overwrite them. */
    allowFill: boolean;
    /** Shows the include checkboxes and the fill-all block. */
    multiple: boolean;
    statuses: Record<string, RowStatus>;
    errors: Record<string, string>;
    onChange: (rows: FacilityRow[]) => void;
}

export function ProgramCostFacilityRows({
    rows,
    method,
    disabled,
    allowFill,
    multiple,
    statuses,
    errors,
    onChange
}: ProgramCostFacilityRowsProps) {
    const [fill, setFill] = useState<CostValues>({
        seats: '',
        price: '',
        amount: ''
    });
    const bulk = method === 'bulk';
    const fillLocked = disabled || !allowFill;

    function update(index: number, patch: Partial<FacilityRow>) {
        onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
    }

    function subtotal(row: FacilityRow): string {
        if (statuses[String(row.facilityId)] === 'saved') return 'Saved';
        if (!row.included) return 'Skipped';
        const total = rowTotalCents(method, row);
        return total === null ? '--' : formatUsd(total);
    }

    return (
        <div className="space-y-3">
            {multiple && (
                <div className="rounded-md border p-3">
                    <p className="mb-2 text-xs text-muted-foreground">
                        Same values for every facility
                    </p>
                    <div className="flex flex-wrap items-end gap-2">
                        {bulk ? (
                            <ProgramCostField
                                compact
                                label="Amount ($)"
                                value={fill.amount}
                                disabled={fillLocked}
                                onChange={(amount) =>
                                    setFill({ ...fill, amount })
                                }
                            />
                        ) : (
                            <>
                                <ProgramCostField
                                    compact
                                    label="Seats"
                                    value={fill.seats}
                                    disabled={fillLocked}
                                    numeric
                                    onChange={(seats) =>
                                        setFill({ ...fill, seats })
                                    }
                                />
                                <ProgramCostField
                                    compact
                                    label="Price ($)"
                                    value={fill.price}
                                    disabled={fillLocked}
                                    onChange={(price) =>
                                        setFill({ ...fill, price })
                                    }
                                />
                            </>
                        )}
                        <Button
                            type="button"
                            variant="outline"
                            disabled={fillLocked}
                            onClick={() =>
                                onChange(fillAll(rows, method, fill))
                            }
                        >
                            Fill all
                        </Button>
                    </div>
                </div>
            )}
            <div className="overflow-x-auto">
                <div className="min-w-[460px]">
                    <div
                        className={`${GRID} text-xs text-muted-foreground`}
                        aria-hidden="true"
                    >
                        <span />
                        <span>Facility</span>
                        {bulk ? (
                            <span className="col-span-2">Amount ($)</span>
                        ) : (
                            <>
                                <span>Seats</span>
                                <span>Price ($)</span>
                            </>
                        )}
                        <span className="text-right">Subtotal</span>
                    </div>
                    {rows.map((row, i) => {
                        const key = String(row.facilityId);
                        const locked = disabled || statuses[key] === 'saved';
                        return (
                            <div key={key}>
                                <div className={GRID}>
                                    {multiple ? (
                                        <Checkbox
                                            checked={row.included}
                                            disabled={locked}
                                            aria-label={`Include ${row.name}`}
                                            onCheckedChange={(v) =>
                                                update(i, {
                                                    included: v === true
                                                })
                                            }
                                        />
                                    ) : (
                                        <span />
                                    )}
                                    <span className="truncate text-sm">
                                        {row.name}
                                    </span>
                                    {bulk ? (
                                        <Input
                                            className="col-span-2"
                                            inputMode="decimal"
                                            value={row.amount}
                                            disabled={locked || !row.included}
                                            aria-label={`${row.name} amount`}
                                            onChange={(e) =>
                                                update(i, {
                                                    amount: e.target.value
                                                })
                                            }
                                        />
                                    ) : (
                                        <>
                                            <Input
                                                inputMode="numeric"
                                                value={row.seats}
                                                disabled={
                                                    locked || !row.included
                                                }
                                                aria-label={`${row.name} seats`}
                                                onChange={(e) =>
                                                    update(i, {
                                                        seats: e.target.value
                                                    })
                                                }
                                            />
                                            <Input
                                                inputMode="decimal"
                                                value={row.price}
                                                disabled={
                                                    locked || !row.included
                                                }
                                                aria-label={`${row.name} price`}
                                                onChange={(e) =>
                                                    update(i, {
                                                        price: e.target.value
                                                    })
                                                }
                                            />
                                        </>
                                    )}
                                    <span className="text-right text-sm text-muted-foreground">
                                        {subtotal(row)}
                                    </span>
                                </div>
                                {errors[key] && (
                                    <p
                                        role="alert"
                                        className="px-0.5 pb-1 text-xs text-destructive"
                                    >
                                        {errors[key]}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
