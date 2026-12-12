import type { ComponentType } from 'react';
import LearningPlatformsGate from './LearningPlatformsGate';

export function withLearningPlatformsGate(
    title: string,
    Page: ComponentType
): ComponentType {
    function Gated() {
        return (
            <LearningPlatformsGate title={title}>
                <Page />
            </LearningPlatformsGate>
        );
    }
    return Gated;
}
