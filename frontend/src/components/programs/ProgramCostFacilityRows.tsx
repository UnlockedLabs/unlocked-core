import { useId, useState } from 'react';
import { FieldArrayWithId, useFormContext } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ProgramCostField } from '@/components/programs/ProgramCostField';
import {
    CostValues,
    FacilityRow,
    RowStatus,
    fillAll,
    formatUsd,
    rowTotalCents
} from '@/lib/programCost';
import { CostFormInput } from '@/lib/validation';
import { PricingMethod } from '@/types/cost';

const GRID =
    'grid grid-cols-[28px_1fr_84px_96px_96px] items-start gap-2 px-0.5 py-1';

interface ProgramCostFacilityRowsProps {
    /** useFieldArray's fields. Their ids key the rows; their values are only
     * as fresh as the last array change, so the inputs read the form. */
    fields: FieldArrayWithId<CostFormInput, 'rows'>[];
    /** The rows' current values, for the subtotals. */
    rows: FacilityRow[];
    method: PricingMethod;
    /** Locks every input while a save is in flight. */
    disabled: boolean;
    /** False once some records are saved, so fill-all can't overwrite them. */
    allowFill: boolean;
    /** Shows the include checkboxes and the fill-all block. */
    multiple: boolean;
    statuses: Record<string, RowStatus>;
    /** The server's message for each facility that was not saved. */
    saveErrors: Record<string, string>;
    /** Runs after the user changes a facility's row. */
    onRowEdit: (facilityKey: string) => void;
    onFill: (rows: FacilityRow[]) => void;
}

export function ProgramCostFacilityRows({
    fields,
    rows,
    method,
    disabled,
    allowFill,
    multiple,
    statuses,
    saveErrors,
    onRowEdit,
    onFill
}: ProgramCostFacilityRowsProps) {
    const { control } = useFormContext<CostFormInput>();
    const [fill, setFill] = useState<CostValues>({
        seats: '',
        price: '',
        amount: ''
    });
    const bulk = method === 'bulk';
    const fillLocked = disabled || !allowFill;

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
                            <FillField
                                label="Amount ($)"
                                value={fill.amount}
                                disabled={fillLocked}
                                onChange={(amount) =>
                                    setFill({ ...fill, amount })
                                }
                            />
                        ) : (
                            <>
                                <FillField
                                    label="Seats"
                                    value={fill.seats}
                                    disabled={fillLocked}
                                    numeric
                                    onChange={(seats) =>
                                        setFill({ ...fill, seats })
                                    }
                                />
                                <FillField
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
                            onClick={() => onFill(fillAll(rows, method, fill))}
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
                    {fields.map((field, i) => {
                        const row = rows[i];
                        const key = String(row.facilityId);
                        const locked = disabled || statuses[key] === 'saved';
                        const off = locked || !row.included;
                        const edited = () => onRowEdit(key);
                        return (
                            <div key={field.id}>
                                <div className={GRID}>
                                    <div className="flex h-9 items-center">
                                        {multiple && (
                                            <FormField
                                                control={control}
                                                name={`rows.${i}.included`}
                                                render={({ field: box }) => (
                                                    <Checkbox
                                                        checked={box.value}
                                                        disabled={locked}
                                                        aria-label={`Include ${row.name}`}
                                                        onCheckedChange={(
                                                            v
                                                        ) => {
                                                            box.onChange(
                                                                v === true
                                                            );
                                                            edited();
                                                        }}
                                                    />
                                                )}
                                            />
                                        )}
                                    </div>
                                    <span className="truncate text-sm leading-9">
                                        {row.name}
                                    </span>
                                    {bulk ? (
                                        <ProgramCostField
                                            name={`rows.${i}.amount`}
                                            label={`${row.name} amount`}
                                            hideLabel
                                            className="col-span-2"
                                            disabled={off}
                                            onChange={edited}
                                        />
                                    ) : (
                                        <>
                                            <ProgramCostField
                                                name={`rows.${i}.seats`}
                                                label={`${row.name} seats`}
                                                hideLabel
                                                numeric
                                                disabled={off}
                                                onChange={edited}
                                            />
                                            <ProgramCostField
                                                name={`rows.${i}.price`}
                                                label={`${row.name} price`}
                                                hideLabel
                                                disabled={off}
                                                onChange={edited}
                                            />
                                        </>
                                    )}
                                    <span className="text-right text-sm leading-9 text-muted-foreground">
                                        {subtotal(row)}
                                    </span>
                                </div>
                                {saveErrors[key] && (
                                    <p
                                        role="alert"
                                        className="px-0.5 pb-1 text-xs text-destructive"
                                    >
                                        {saveErrors[key]}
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

interface FillFieldProps {
    label: string;
    value: string;
    disabled: boolean;
    numeric?: boolean;
    onChange: (value: string) => void;
}

/** An input in the fill-all bar. It holds values to copy, so it sits outside
 * the form. */
function FillField({
    label,
    value,
    disabled,
    numeric,
    onChange
}: FillFieldProps) {
    const id = useId();
    return (
        <div className="space-y-1.5">
            <Label
                htmlFor={id}
                className="text-xs font-normal text-muted-foreground"
            >
                {label}
            </Label>
            <Input
                id={id}
                className="w-28"
                inputMode={numeric ? 'numeric' : 'decimal'}
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}
