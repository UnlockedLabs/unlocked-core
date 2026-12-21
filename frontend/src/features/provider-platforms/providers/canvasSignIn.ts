import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/provider-platforms/requestTimeout';

// What the platform provider saved from Canvas when sign-in was set up.
export interface CanvasSAMLSettings {
    configured: boolean;
    entity_id?: string;
    acs_url?: string;
    signing_certificates?: number;
    updated_at?: string;
    // Residents' Canvas logins setting up moved to UnlockEd's sign-in, and
    // those it couldn't, which move when the resident next opens a course.
    logins?: { moved: number; left: number };
}

// loginsLeftWarning tells staff residents' logins are still on the sign-in
// UnlockEd replaced, which Canvas removes along with that sign-in. It reads
// the logins count setting up and saving the browser address answer with.
export function loginsLeftWarning(answer?: unknown) {
    const logins = (answer as { logins?: { left?: number } } | undefined)
        ?.logins;
    const left = typeof logins?.left === 'number' ? logins.left : 0;
    if (left === 0) return '';
    return `${left} resident ${left === 1 ? 'login was' : 'logins were'} not moved to UnlockEd's sign-in yet. Don't remove the old sign-in from Canvas until they are: set up resident sign-in again, or they move when each resident next opens a course.`;
}

export const canvasSignInKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/saml`;

// registerCanvasSignIn adds UnlockEd as a SAML sign-in provider in Canvas, or
// updates it, and saves Canvas's sign-in settings.
export function registerCanvasSignIn(providerId: number) {
    return API.post<CanvasSAMLSettings, object>(
        `platform-provider/providers/${providerId}/saml/register`,
        {},
        undefined,
        CANVAS_REQUEST_TIMEOUT_MS
    );
}
