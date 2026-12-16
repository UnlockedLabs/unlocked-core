// Platform setup calls that wait on Canvas: the service gives Canvas at most
// 8 seconds, so its own message always arrives well within this limit.
export const CANVAS_REQUEST_TIMEOUT_MS = 30000;
