import type {
    PricingMethod,
    ProgramCost,
    ProgramCostPatch,
    ProgramCostPayload
} from '../types/cost';

// Parsing, totals and payloads for the cost entry form, kept free of React and
// of path aliases so `node --test` runs them directly. The form's rules live in
// costFormSchema; the server stays the authority on all of them.

/** $100,000,000, in cents. The server only rejects negatives, so this keeps
 * seats x price well inside the safe integer range. */
export const MAX_AMOUNT_CENTS = 10_000_000_000;
export const MAX_SEATS = 1_000_000;

export const TIMED_OUT_MESSAGE =
    'The request did not finish, so this record may already be saved. Check before saving again; a retry may report an overlap.';

export type CostScope = 'statewide' | 'facility';
export type RowStatus = 'saved' | 'failed';

export interface CostValues {
    seats: string;
    price: string;
    amount: string;
}

export interface FacilityRow extends CostValues {
    facilityId: number;
    name: string;
    included: boolean;
}

/** The form as the user sees it: every input is the string typed. For a
 * statewide record the values are the top-level ones; for a facility form each
 * row carries its own. */
export interface CostFormState extends CostValues {
    scope: CostScope;
    method: PricingMethod;
    startDate: string;
    endDate: string;
    rows: FacilityRow[];
}

export interface CostPayloadEntry {
    key: string;
    body: ProgramCostPayload;
}

export const STATEWIDE_KEY = 'statewide';

const DOLLARS = /^\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{1,2}))?$/;

export type DollarsResult = { cents: number } | { error: 'invalid' | 'large' };

export function readDollars(input: string): DollarsResult {
    const m = DOLLARS.exec(input.trim());
    const whole = m?.[1].replace(/,/g, '') ?? '';
    const frac = m?.[2];
    if (!m || (whole === '' && frac === undefined)) {
        return { error: 'invalid' };
    }
    if (whole.length > 12) return { error: 'large' };
    const cents = Number(whole) * 100 + Number((frac ?? '').padEnd(2, '0'));
    return cents > MAX_AMOUNT_CENTS ? { error: 'large' } : { cents };
}

export function parseDollarsToCents(input: string): number | null {
    const r = readDollars(input);
    return 'cents' in r ? r.cents : null;
}

const SEATS = /^(\d{1,3}(?:,\d{3})+|\d+)$/;

export type SeatsResult = { seats: number } | { error: 'invalid' | 'large' };

export function parseSeats(input: string): SeatsResult {
    const m = SEATS.exec(input.trim());
    const seats = m ? Number(m[1].replace(/,/g, '')) : 0;
    if (seats < 1) return { error: 'invalid' };
    return seats > MAX_SEATS ? { error: 'large' } : { seats };
}

export function centsToDollars(cents: number): string {
    const whole = Math.trunc(cents / 100);
    const frac = cents % 100;
    return frac === 0
        ? String(whole)
        : `${whole}.${String(frac).padStart(2, '0')}`;
}

export function formatUsd(cents: number): string {
    const whole = Math.trunc(cents / 100).toLocaleString('en-US');
    return `$${whole}.${String(cents % 100).padStart(2, '0')}`;
}

export function parseIsoDate(s: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 1000) return null;
    const date = new Date(Date.UTC(y, mo - 1, d));
    const real =
        date.getUTCFullYear() === y &&
        date.getUTCMonth() === mo - 1 &&
        date.getUTCDate() === d;
    return real ? date : null;
}

/** The last day of a 12 month record starting on start: the day before the
 * same date a year later. Mirrors the programs service's DefaultCostEndDate. */
export function defaultEndDate(start: string): string {
    const date = parseIsoDate(start);
    if (!date) return '';
    const end = new Date(
        Date.UTC(
            date.getUTCFullYear() + 1,
            date.getUTCMonth(),
            date.getUTCDate() - 1
        )
    );
    return end.getUTCFullYear() > 9999 ? '' : end.toISOString().slice(0, 10);
}

interface Amounts {
    totalCents: number;
    fields: Pick<
        ProgramCostPayload,
        'seats_purchased' | 'price_per_seat_cents' | 'total_amount_cents'
    >;
}

// Reads only the fields the pricing method uses, so values left over from the
// other method never reach a payload. Null while any of them is not valid.
function readAmounts(method: PricingMethod, v: CostValues): Amounts | null {
    if (method === 'bulk') {
        const total = readDollars(v.amount);
        if ('error' in total) return null;
        return {
            totalCents: total.cents,
            fields: { total_amount_cents: total.cents }
        };
    }
    const seats = parseSeats(v.seats);
    const price = readDollars(v.price);
    if ('error' in seats || 'error' in price) return null;
    const total = seats.seats * price.cents;
    if (total > MAX_AMOUNT_CENTS) return null;
    return {
        totalCents: total,
        fields: {
            seats_purchased: seats.seats,
            price_per_seat_cents: price.cents
        }
    };
}

/** What one record costs in all, or null while its inputs are incomplete. */
export function rowTotalCents(
    method: PricingMethod,
    v: CostValues
): number | null {
    return readAmounts(method, v)?.totalCents ?? null;
}

/** Copies the values the pricing method uses onto every row, leaving the
 * other method's values as the user typed them. */
export function fillAll(
    rows: FacilityRow[],
    method: PricingMethod,
    v: CostValues
): FacilityRow[] {
    return rows.map((r) =>
        method === 'bulk'
            ? { ...r, amount: v.amount }
            : { ...r, seats: v.seats, price: v.price }
    );
}

interface RecordSource {
    key: string;
    facilityId?: number;
    name: string;
    values: CostValues;
}

// What the form saves as records: the statewide values, or each included
// facility row. Totals, validation and payloads all read this one list.
function recordSources(state: CostFormState): RecordSource[] {
    if (state.scope === 'statewide') {
        return [{ key: STATEWIDE_KEY, name: '', values: state }];
    }
    return state.rows
        .filter((r) => r.included)
        .map((r) => ({
            key: String(r.facilityId),
            facilityId: r.facilityId,
            name: r.name,
            values: r
        }));
}

export function computeTotals(state: CostFormState): {
    totalCents: number;
    recordCount: number;
} {
    let totalCents = 0;
    let recordCount = 0;
    for (const src of recordSources(state)) {
        const a = readAmounts(state.method, src.values);
        if (a) {
            totalCents += a.totalCents;
            recordCount++;
        }
    }
    return { totalCents, recordCount };
}

/** One create body per record the form saves, keyed so a retry can tell which
 * were saved. Call it only once costFormSchema has passed. */
export function buildCostPayloads(state: CostFormState): CostPayloadEntry[] {
    const base = {
        pricing_method: state.method,
        start_date: state.startDate,
        end_date: state.endDate
    };
    const entries: CostPayloadEntry[] = [];
    for (const src of recordSources(state)) {
        const a = readAmounts(state.method, src.values);
        if (!a) continue;
        const facility =
            src.facilityId === undefined ? {} : { facility_id: src.facilityId };
        entries.push({
            key: src.key,
            body: { ...facility, ...base, ...a.fields }
        });
    }
    return entries;
}

export function pendingPayloads(
    entries: CostPayloadEntry[],
    statuses: Record<string, RowStatus>
): CostPayloadEntry[] {
    return entries.filter((e) => statuses[e.key] !== 'saved');
}

export function rowStatusFromResponse(resp: {
    success: boolean;
    status?: number;
    message?: string;
}): { status: 'saved' } | { status: 'failed'; message: string } {
    if (resp.success) return { status: 'saved' };
    if (!resp.status) return { status: 'failed', message: TIMED_OUT_MESSAGE };
    const message = resp.message ?? '';
    return {
        status: 'failed',
        message: message === '' ? 'Could not save this cost record' : message
    };
}

const dateOnly = (s: string) => s.slice(0, 10);

function valuesOf(cost: ProgramCost): CostValues {
    return {
        seats:
            cost.seats_purchased === null ? '' : String(cost.seats_purchased),
        price:
            cost.price_per_seat_cents === null
                ? ''
                : centsToDollars(cost.price_per_seat_cents),
        amount:
            cost.total_amount_cents === null
                ? ''
                : centsToDollars(cost.total_amount_cents)
    };
}

/** The edit form for a stored record. Dates are cut from the RFC3339 string,
 * not parsed, so no timezone can move them. */
export function costToFormState(cost: ProgramCost): CostFormState {
    const empty: CostValues = { seats: '', price: '', amount: '' };
    const values = valuesOf(cost);
    const statewide = cost.facility_id === null;
    return {
        ...(statewide ? values : empty),
        scope: statewide ? 'statewide' : 'facility',
        method: cost.pricing_method,
        startDate: dateOnly(cost.start_date),
        endDate: dateOnly(cost.end_date),
        rows: statewide
            ? []
            : [
                  {
                      facilityId: cost.facility_id ?? 0,
                      name: cost.facility_name ?? '',
                      included: true,
                      ...values
                  }
              ]
    };
}

/** The edit body: only what changed. A pricing method switch sends the new
 * method with all of its amounts, and the service clears the old method's.
 * Never sends facility_id. Call it only once costFormSchema has passed. */
export function buildCostPatch(
    original: ProgramCost,
    state: CostFormState
): ProgramCostPatch {
    const v = state.scope === 'statewide' ? state : state.rows[0];
    if (!v) return {};
    const a = readAmounts(state.method, v);
    if (!a) return {};

    const patch: ProgramCostPatch = {};
    const switched = state.method !== original.pricing_method;
    if (switched) patch.pricing_method = state.method;
    const { seats_purchased, price_per_seat_cents, total_amount_cents } =
        a.fields;
    if (
        seats_purchased !== undefined &&
        (switched || seats_purchased !== original.seats_purchased)
    ) {
        patch.seats_purchased = seats_purchased;
    }
    if (
        price_per_seat_cents !== undefined &&
        (switched || price_per_seat_cents !== original.price_per_seat_cents)
    ) {
        patch.price_per_seat_cents = price_per_seat_cents;
    }
    if (
        total_amount_cents !== undefined &&
        (switched || total_amount_cents !== original.total_amount_cents)
    ) {
        patch.total_amount_cents = total_amount_cents;
    }
    if (state.startDate !== dateOnly(original.start_date)) {
        patch.start_date = state.startDate;
    }
    if (state.endDate !== dateOnly(original.end_date)) {
        patch.end_date = state.endDate;
    }
    return patch;
}
