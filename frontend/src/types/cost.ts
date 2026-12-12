export type PricingMethod = 'per_seat' | 'bulk';

/** A cost record as the programs service answers with it. Dates are RFC3339
 * datetimes; money is in cents. */
export interface ProgramCost {
    id: number;
    program_id: number;
    facility_id: number | null;
    facility_name: string | null;
    pricing_method: PricingMethod;
    start_date: string;
    end_date: string;
    seats_purchased: number | null;
    price_per_seat_cents: number | null;
    total_amount_cents: number | null;
    funding_type: string;
    total_cents: number;
}

/** The body of a create. Dates are YYYY-MM-DD. A statewide record leaves out
 * facility_id. */
export interface ProgramCostPayload {
    facility_id?: number;
    pricing_method: PricingMethod;
    start_date: string;
    end_date: string;
    seats_purchased?: number;
    price_per_seat_cents?: number;
    total_amount_cents?: number;
}

/** The body of an edit: only what changed, and never facility_id. */
export type ProgramCostPatch = Partial<Omit<ProgramCostPayload, 'facility_id'>>;
