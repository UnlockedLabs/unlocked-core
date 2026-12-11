import type {
    PricingMethod,
    ProgramCost,
    ProgramCostPatch,
    ProgramCostPayload
} from '../types/cost';

// Logic for the cost entry form, kept free of React and of path aliases so
// `node --test` runs it directly. The server stays the authority on every rule
// here; these checks only save the user a round trip.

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

export function parseSeats(input: string): number | null {
    const t = input.trim();
    if (!/^\d{1,7}$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= MAX_SEATS ? n : null;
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

function parseIsoDate(s: string): Date | null {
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

type AmountError = 'seats' | 'price' | 'amount' | 'large';
type Amounts =
    | {
          ok: true;
          totalCents: number;
          fields: Pick<
              ProgramCostPayload,
              'seats_purchased' | 'price_per_seat_cents' | 'total_amount_cents'
          >;
      }
    | { ok: false; error: AmountError };

// Reads only the fields the pricing method uses, so values left over from the
// other method never reach a payload.
function readAmounts(method: PricingMethod, v: CostValues): Amounts {
    if (method === 'bulk') {
        const total = readDollars(v.amount);
        if ('error' in total) {
            return {
                ok: false,
                error: total.error === 'large' ? 'large' : 'amount'
            };
        }
        return {
            ok: true,
            totalCents: total.cents,
            fields: { total_amount_cents: total.cents }
        };
    }
    const seats = parseSeats(v.seats);
    if (seats === null) return { ok: false, error: 'seats' };
    const priceResult = readDollars(v.price);
    if ('error' in priceResult) {
        return {
            ok: false,
            error: priceResult.error === 'large' ? 'large' : 'price'
        };
    }
    const price = priceResult.cents;
    const total = seats * price;
    if (total > MAX_AMOUNT_CENTS) return { ok: false, error: 'large' };
    return {
        ok: true,
        totalCents: total,
        fields: { seats_purchased: seats, price_per_seat_cents: price }
    };
}

/** What one record costs in all, or null while its inputs are incomplete. */
export function rowTotalCents(
    method: PricingMethod,
    v: CostValues
): number | null {
    const a = readAmounts(method, v);
    return a.ok ? a.totalCents : null;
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
        if (a.ok) {
            totalCents += a.totalCents;
            recordCount++;
        }
    }
    return { totalCents, recordCount };
}

function rowError(name: string, method: PricingMethod, e: AmountError): string {
    if (e === 'large') return `${name}'s total is too large`;
    return method === 'bulk'
        ? `${name} needs an amount. Fill it in or skip it`
        : `${name} needs a whole number of seats and a price. Fill it in or skip it`;
}

const STATEWIDE_ERRORS: Record<AmountError, string> = {
    seats: 'Enter the number of seats purchased',
    price: 'Enter a price per seat',
    amount: 'Enter a total amount',
    large: 'The total is too large'
};

/** The first thing wrong with the form, or null. */
export function validateCostForm(state: CostFormState): string | null {
    const sources = recordSources(state);
    if (sources.length === 0) return 'Select at least one facility';
    for (const src of sources) {
        const a = readAmounts(state.method, src.values);
        if (a.ok) continue;
        return state.scope === 'statewide'
            ? STATEWIDE_ERRORS[a.error]
            : rowError(src.name, state.method, a.error);
    }
    if (!parseIsoDate(state.startDate) || !parseIsoDate(state.endDate)) {
        return 'Enter a start and end date';
    }
    if (state.endDate < state.startDate) {
        return "End date can't be before the start date";
    }
    return null;
}

/** One create body per record the form saves, keyed so a retry can tell which
 * were saved. Empty when the form is invalid. */
export function buildCostPayloads(state: CostFormState): CostPayloadEntry[] {
    if (validateCostForm(state) !== null) return [];
    const base = {
        pricing_method: state.method,
        start_date: state.startDate,
        end_date: state.endDate
    };
    const entries: CostPayloadEntry[] = [];
    for (const src of recordSources(state)) {
        const a = readAmounts(state.method, src.values);
        if (!a.ok) continue;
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
 * Never sends facility_id. Empty when the form is invalid. */
export function buildCostPatch(
    original: ProgramCost,
    state: CostFormState
): ProgramCostPatch {
    if (validateCostForm(state) !== null) return {};
    const v = state.scope === 'statewide' ? state : state.rows[0];
    if (!v) return {};
    const a = readAmounts(state.method, v);
    if (!a.ok) return {};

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
