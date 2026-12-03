import InsightsShell from './InsightsShell';
import KnowledgeCenterTab from './KnowledgeCenterTab';

// The Knowledge Center's insights: what was the Knowledge Center tab on Insights.
export default function KnowledgeCenterInsightsPage() {
    return (
        <InsightsShell
            title="Knowledge Center Insights"
            subtitle="How residents use the Knowledge Center"
        >
            {({ dateParams, selectedFacility, rangeLabel }) => (
                <KnowledgeCenterTab
                    dateParams={dateParams}
                    selectedFacility={selectedFacility}
                    rangeLabel={rangeLabel}
                />
            )}
        </InsightsShell>
    );
}
