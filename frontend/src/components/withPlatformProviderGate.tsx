import type { ComponentType } from 'react';
import PlatformProviderGate from './PlatformProviderGate';

export function withPlatformProviderGate(
    title: string,
    Page: ComponentType
): ComponentType {
    function Gated() {
        return (
            <PlatformProviderGate title={title}>
                <Page />
            </PlatformProviderGate>
        );
    }
    return Gated;
}
