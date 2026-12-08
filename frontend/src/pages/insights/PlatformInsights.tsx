import { Link } from 'react-router-dom';
import { useAuth, hasFeature, hasPermission } from '@/auth/useAuth';
import { FeatureAccess } from '@/types';
import InsightsShell from './InsightsShell';
import OverviewTab from './OverviewTab';
import {
    KNOWLEDGE_CENTER_INSIGHTS_PATH,
    PROGRAM_INSIGHTS_PATH
} from './insightsPaths';

function ToolLink({
    question,
    to,
    label
}: {
    question: string;
    to: string;
    label: string;
}) {
    return (
        <p className="text-gray-700 dark:text-gray-300">
            {question}{' '}
            <Link
                to={to}
                className="font-medium text-brand hover:text-brand-dark dark:text-[#8fb55e] underline underline-offset-2"
            >
                {label}
            </Link>
        </p>
    );
}

// Platform engagement only. Program and Knowledge Center insights live on their
// own tools' pages; each link shows only to users who can open that page.
export default function PlatformInsightsPage() {
    const { user } = useAuth();
    const hasPrograms =
        !!user &&
        hasFeature(user, FeatureAccess.ProgramAccess) &&
        hasPermission(user, { screen: 'program_insights', action: 'view' });
    const hasKnowledgeCenter =
        !!user &&
        hasFeature(user, FeatureAccess.OpenContentAccess) &&
        hasPermission(user, {
            screen: 'knowledge_center_insights',
            action: 'view'
        });

    const links =
        hasPrograms || hasKnowledgeCenter ? (
            <>
                {hasPrograms && (
                    <ToolLink
                        question="Looking for program insights?"
                        to={PROGRAM_INSIGHTS_PATH}
                        label="Go to Program Tracking Insights"
                    />
                )}
                {hasKnowledgeCenter && (
                    <ToolLink
                        question="Looking for Knowledge Center insights?"
                        to={KNOWLEDGE_CENTER_INSIGHTS_PATH}
                        label="Go to Knowledge Center Insights"
                    />
                )}
            </>
        ) : undefined;

    return (
        <InsightsShell
            title="Platform Insights"
            subtitle="Cross-facility platform activity and engagement"
            links={links}
        >
            {({ dateParams, selectedFacility, canSwitch, rangeLabel }) => (
                <OverviewTab
                    dateParams={dateParams}
                    selectedFacility={selectedFacility}
                    canSwitch={canSwitch}
                    rangeLabel={rangeLabel}
                />
            )}
        </InsightsShell>
    );
}
