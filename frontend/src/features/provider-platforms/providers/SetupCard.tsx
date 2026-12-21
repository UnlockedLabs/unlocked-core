import type { ReactNode } from 'react';

export default function SetupCard({
    title,
    description,
    children
}: {
    title: string;
    description?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <section className="bg-card rounded-lg border border-border p-6 space-y-4">
            <div className="space-y-1">
                <h2 className="text-sm font-semibold text-foreground">
                    {title}
                </h2>
                {description && (
                    <div className="text-sm text-muted-foreground">
                        {description}
                    </div>
                )}
            </div>
            {children}
        </section>
    );
}

export function AboutPlatform({
    name,
    about
}: {
    name: string;
    about: readonly string[];
}) {
    return (
        <SetupCard title={`About ${name}`}>
            <ul className="list-disc space-y-1 pl-5 text-sm">
                {about.map((line) => (
                    <li key={line}>{line}</li>
                ))}
            </ul>
        </SetupCard>
    );
}
