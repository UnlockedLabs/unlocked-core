import { MutableRefObject, useRef, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import API from '@/api/api';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { FormModal } from '@/components/shared';
import { ProgramCostField } from '@/components/programs/ProgramCostField';
import { ProgramCostFacilityRows } from '@/components/programs/ProgramCostFacilityRows';
import {
    CostFormState,
    CostScope,
    FacilityRow,
    RowStatus,
    STATEWIDE_KEY,
    buildCostPatch,
    buildCostPayloads,
    computeTotals,
    costRecordEventProps,
    costToFormState,
    defaultEndDate,
    formatUsd,
    pendingPayloads,
    rowStatusFromResponse
} from '@/lib/programCost';
import {
    ANALYTICS_EVENTS,
    captureEvent,
    programFacilityProps
} from '@/lib/events';
import { CostFormInput, costFormSchema } from '@/lib/validation';
import {
    PricingMethod,
    ProgramCost,
    ProgramCostPatch,
    ProgramCostPayload
} from '@/types/cost';

interface FacilityOption {
    id: number;
    name: string;
}

interface ProgramCostFormModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    program: { id: number; name: string; facilities: FacilityOption[] };
    /** Already formatted for display; empty when the program has none. */
    fundingTypeLabel: string;
    /** Opens the form for this facility only, with no scope question. */
    facilityId?: number;
    /** Opens the form to edit this record. */
    cost?: ProgramCost;
    onSaved?: () => void;
}

export function ProgramCostFormModal(props: ProgramCostFormModalProps) {
    const { open, onOpenChange, onSaved, cost, program } = props;
    // A save sends one request per facility. Closing the dialog mid-save would
    // unmount the form while the requests keep going, losing their errors.
    const savingRef = useRef(false);
    // Set once any record is saved, so every way of closing the dialog tells
    // the caller to refresh, including after a partial save.
    const savedRef = useRef(false);
    function requestOpenChange(next: boolean) {
        if (!next && savingRef.current) return;
        if (!next && savedRef.current) {
            savedRef.current = false;
            onSaved?.();
        }
        onOpenChange(next);
    }
    // The dialog unmounts its content when closed, so the form inside starts
    // fresh every time it opens.
    return (
        <FormModal
            open={open}
            onOpenChange={requestOpenChange}
            title={cost ? 'Edit Cost' : 'Add Cost'}
            description={program.name}
            className="sm:max-w-175 max-h-[90vh] overflow-y-auto"
            titleClassName="text-foreground"
            preventOutsideClose
        >
            <ProgramCostForm
                {...props}
                onOpenChange={requestOpenChange}
                savingRef={savingRef}
                savedRef={savedRef}
            />
        </FormModal>
    );
}

function initialState(
    facilities: FacilityOption[],
    facilityId?: number,
    cost?: ProgramCost
): CostFormState {
    if (cost) return costToFormState(cost);
    const empty = { seats: '', price: '', amount: '' };
    const chosen =
        facilityId === undefined
            ? facilities
            : [
                  facilities.find((f) => f.id === facilityId) ?? {
                      id: facilityId,
                      name: `Facility ${facilityId}`
                  }
              ];
    return {
        ...empty,
        scope: 'facility',
        method: 'per_seat',
        startDate: '',
        endDate: '',
        rows: chosen.map((f) => ({
            facilityId: f.id,
            name: f.name,
            included: true,
            ...empty
        }))
    };
}

function ProgramCostForm({
    onOpenChange,
    program,
    fundingTypeLabel,
    facilityId,
    cost,
    savingRef,
    savedRef
}: ProgramCostFormModalProps & {
    savingRef: MutableRefObject<boolean>;
    savedRef: MutableRefObject<boolean>;
}) {
    const form = useForm<CostFormInput>({
        resolver: zodResolver(costFormSchema),
        defaultValues: initialState(program.facilities, facilityId, cost)
    });
    const { fields, replace } = useFieldArray({
        control: form.control,
        name: 'rows'
    });
    const state: CostFormState = form.watch();
    const { errors, isSubmitted } = form.formState;
    const [endTouched, setEndTouched] = useState(cost !== undefined);
    const [statuses, setStatuses] = useState<Record<string, RowStatus>>({});
    const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
    const [formError, setFormError] = useState('');
    const [saving, setSaving] = useState(false);

    const fixedScope = cost !== undefined || facilityId !== undefined;
    const anySaved = Object.values(statuses).includes('saved');
    const { totalCents, recordCount } = computeTotals(state);
    const statewide = state.scope === 'statewide';
    // react-hook-form moves an array's own error to root once it has fields.
    const rowsError = errors.rows?.root?.message ?? errors.rows?.message;

    /** Runs after every change the user makes. A save message is about the
     * values that were sent, so it goes: one facility's, or all of them. */
    function edited(facilityKey?: string) {
        setFormError('');
        setRowErrors((errs) =>
            facilityKey === undefined
                ? {}
                : Object.fromEntries(
                      Object.entries(errs).filter(
                          ([key]) => key !== facilityKey
                      )
                  )
        );
        // After a failed save, check the whole form again: react-hook-form
        // only re-checks the field typed in, and a message can depend on
        // another field (an end date on the start date, a total on the seats).
        if (isSubmitted) void form.trigger();
    }

    function changeScope(scope: CostScope) {
        form.setValue('scope', scope);
        edited();
    }

    function changeMethod(method: PricingMethod) {
        form.setValue('method', method);
        edited();
    }

    function fillRows(rows: FacilityRow[]) {
        replace(rows);
        edited();
    }

    function changeStart(startDate: string) {
        if (!endTouched) form.setValue('endDate', defaultEndDate(startDate));
        edited();
    }

    /** Resolves true when everything was saved. */
    async function saveNew(): Promise<boolean> {
        const pending = pendingPayloads(buildCostPayloads(state), statuses);
        const nextStatuses = { ...statuses };
        const nextErrors: Record<string, string> = {};
        for (const entry of pending) {
            const resp = await API.post<ProgramCost, ProgramCostPayload>(
                `programs/${program.id}/costs`,
                entry.body
            );
            const result = rowStatusFromResponse(resp);
            if (result.status === 'saved') {
                nextStatuses[entry.key] = 'saved';
                captureEvent(ANALYTICS_EVENTS.ProgramCostCreated, {
                    ...costRecordEventProps(entry.body),
                    ...programFacilityProps(entry.body.facility_id)
                });
                continue;
            }
            nextStatuses[entry.key] = 'failed';
            nextErrors[entry.key] = result.message;
            if (resp.status === 401 || resp.status === 403) break;
        }
        setStatuses(nextStatuses);
        setRowErrors(nextErrors);
        if (Object.values(nextStatuses).includes('saved')) {
            savedRef.current = true;
        }
        const failed = Object.keys(nextErrors).length;
        if (failed === 0) {
            const saved = Object.values(nextStatuses).filter(
                (s) => s === 'saved'
            ).length;
            toast.success(
                saved === 1
                    ? 'Cost record saved'
                    : `${saved} cost records saved`
            );
            return true;
        }
        setFormError(
            nextErrors[STATEWIDE_KEY] ??
                'Some cost records were not saved. Fix the marked facilities and save again. Facilities already saved are not sent again.'
        );
        return false;
    }

    async function saveEdit(existing: ProgramCost): Promise<boolean> {
        const patch = buildCostPatch(existing, state);
        if (Object.keys(patch).length === 0) {
            setFormError('Nothing has changed');
            return false;
        }
        const resp = await API.patch<ProgramCost, ProgramCostPatch>(
            `programs/${program.id}/costs/${existing.id}`,
            patch
        );
        const result = rowStatusFromResponse(resp);
        if (result.status === 'failed') {
            setFormError(result.message);
            return false;
        }
        toast.success('Cost record updated');
        savedRef.current = true;
        captureEvent(ANALYTICS_EVENTS.ProgramCostEdited, {
            ...costRecordEventProps({
                facility_id: existing.facility_id,
                pricing_method: patch.pricing_method ?? existing.pricing_method
            }),
            ...programFacilityProps(existing.facility_id)
        });
        return true;
    }

    async function handleSave() {
        if (saving) return;
        setSaving(true);
        savingRef.current = true;
        setFormError('');
        setRowErrors({});
        let done = false;
        try {
            done = await (cost ? saveEdit(cost) : saveNew());
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
        if (done) onOpenChange(false);
    }

    const offered = program.facilities.length;
    const totalLabel = cost
        ? 'Total'
        : statewide
          ? 'Statewide total'
          : 'Total across included facilities';

    return (
        <Form {...form}>
            <form
                className="space-y-4"
                onSubmit={(e) => {
                    void form.handleSubmit(handleSave)(e);
                }}
            >
                {fundingTypeLabel && (
                    <p className="text-sm text-muted-foreground">
                        Funding type: {fundingTypeLabel}, from the program
                    </p>
                )}

                {!fixedScope && (
                    <fieldset
                        className="space-y-2"
                        disabled={anySaved || saving}
                    >
                        <legend className="mb-2 text-sm font-medium">
                            Is this funding for the whole program or for each
                            facility
                        </legend>
                        <div className="grid grid-cols-2 gap-2">
                            <Choice
                                selected={statewide}
                                title="Whole program, statewide"
                                hint="One amount. Facilities see their share"
                                onClick={() => changeScope('statewide')}
                            />
                            <Choice
                                selected={!statewide}
                                title="Per facility"
                                hint={`Offered at ${offered} ${offered === 1 ? 'facility' : 'facilities'}`}
                                onClick={() => changeScope('facility')}
                            />
                        </div>
                    </fieldset>
                )}

                <fieldset className="space-y-2" disabled={anySaved || saving}>
                    <legend className="mb-2 text-sm font-medium">
                        How is it paid for
                    </legend>
                    <div className="grid grid-cols-2 gap-2">
                        {(
                            [
                                ['per_seat', 'Per seat'],
                                ['bulk', 'Bulk']
                            ] as [PricingMethod, string][]
                        ).map(([method, label]) => (
                            <Choice
                                key={method}
                                selected={state.method === method}
                                title={label}
                                onClick={() => changeMethod(method)}
                            />
                        ))}
                    </div>
                </fieldset>

                {statewide ? (
                    <div className="space-y-2">
                        {state.method === 'per_seat' ? (
                            <div className="grid grid-cols-2 gap-3">
                                <ProgramCostField
                                    name="seats"
                                    label="Seats purchased"
                                    numeric
                                    disabled={saving}
                                    onChange={() => edited()}
                                />
                                <ProgramCostField
                                    name="price"
                                    label="Price per seat ($)"
                                    disabled={saving}
                                    onChange={() => edited()}
                                />
                            </div>
                        ) : (
                            <ProgramCostField
                                name="amount"
                                label="Total amount ($)"
                                disabled={saving}
                                onChange={() => edited()}
                            />
                        )}
                        {!cost && (
                            <p className="text-xs text-muted-foreground">
                                Each facility sees its share, based on seat-days
                                used there.
                            </p>
                        )}
                    </div>
                ) : state.rows.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        This program is not offered at any facility yet.
                    </p>
                ) : (
                    <div className="space-y-1">
                        <ProgramCostFacilityRows
                            fields={fields}
                            rows={state.rows}
                            method={state.method}
                            disabled={saving}
                            allowFill={!anySaved}
                            multiple={!fixedScope}
                            statuses={statuses}
                            saveErrors={rowErrors}
                            onRowEdit={edited}
                            onFill={fillRows}
                        />
                        {!fixedScope && (
                            <p className="text-xs text-muted-foreground">
                                Untick a facility to skip it. Each one is saved
                                as its own record you can edit later.
                            </p>
                        )}
                    </div>
                )}
                {!statewide && rowsError && (
                    <p className="text-sm text-destructive">{rowsError}</p>
                )}

                <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-3">
                        <ProgramCostField
                            name="startDate"
                            label="Start date"
                            type="date"
                            disabled={saving}
                            onChange={changeStart}
                        />
                        <ProgramCostField
                            name="endDate"
                            label="End date"
                            type="date"
                            disabled={saving}
                            onChange={() => {
                                setEndTouched(true);
                                edited();
                            }}
                        />
                    </div>
                    <p className="text-xs text-muted-foreground">
                        End date defaults to 12 months after the start date.
                    </p>
                </div>

                <div
                    className="flex items-center justify-between rounded-md border p-3"
                    aria-live="polite"
                >
                    <div>
                        <p className="text-xs text-muted-foreground">
                            {totalLabel}
                        </p>
                        <p className="text-lg font-medium">
                            {formatUsd(totalCents)}
                        </p>
                    </div>
                    {!cost && (
                        <div className="text-right">
                            <p className="text-xs text-muted-foreground">
                                Records created
                            </p>
                            <p className="text-lg font-medium">{recordCount}</p>
                        </div>
                    )}
                </div>

                {formError && (
                    <p role="alert" className="text-sm text-destructive">
                        {formError}
                    </p>
                )}

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => onOpenChange(false)}
                    >
                        {anySaved ? 'Close' : 'Cancel'}
                    </Button>
                    <Button type="submit" variant="brand" disabled={saving}>
                        {saving
                            ? 'Saving...'
                            : cost
                              ? 'Save Changes'
                              : 'Save Cost'}
                    </Button>
                </DialogFooter>
            </form>
        </Form>
    );
}

interface ChoiceProps {
    selected: boolean;
    title: string;
    hint?: string;
    onClick: () => void;
}

function Choice({ selected, title, hint, onClick }: ChoiceProps) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            onClick={onClick}
            className={`rounded-md border p-3 text-left text-sm disabled:opacity-50 ${selected ? 'border-brand bg-brand/10' : 'hover:bg-muted'}`}
        >
            <span className="block font-medium">{title}</span>
            {hint && (
                <span className="block text-xs text-muted-foreground">
                    {hint}
                </span>
            )}
        </button>
    );
}
