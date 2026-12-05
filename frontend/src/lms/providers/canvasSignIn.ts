import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';

// What the platform provider saved from Canvas when sign-in was set up.
export interface CanvasSAMLSettings {
    configured: boolean;
    entity_id?: string;
    acs_url?: string;
    signing_certificates?: number;
    updated_at?: string;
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
