import type { ScreenName } from '@/types/permissions';

// Lets the API layer report a 401 to AuthProvider without importing it, so a
// session that ends mid-use sends the resident to login instead of leaving
// every click silently failing.
type Handler = () => void;

let handler: Handler | undefined;

export function onSessionExpired(h: Handler): () => void {
    handler = h;
    return () => {
        if (handler === h) handler = undefined;
    };
}

export function reportUnauthorized(): void {
    handler?.();
}

// Data on a page that the server refused to show.
export interface HiddenData {
    screen: ScreenName;
    page: string;
}

type DeniedHandler = (hidden?: HiddenData) => void;

const deniedHandlers = new Set<DeniedHandler>();

export function onPermissionDenied(h: DeniedHandler): () => void {
    deniedHandlers.add(h);
    return () => {
        deniedHandlers.delete(h);
    };
}

// Says the user was refused something, so their permissions are checked again.
// Pass hidden when it's part of the page they're on.
export function reportPermissionDenied(hidden?: HiddenData): void {
    deniedHandlers.forEach((h) => h(hidden));
}
