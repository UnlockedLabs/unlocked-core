import InsightsShell from './InsightsShell';
import ProgramsTab from './ProgramsTab';

// Program Tracking's insights: what was the Programs tab on Insights.
export default function ProgramInsightsPage() {
    return (
        <InsightsShell
            title="Program Tracking Insights"
            subtitle="Enrollment, completion and engagement across programs"
        >
            {({ dateParams, selectedFacility, rangeLabel, scopeLabel }) => (
                <ProgramsTab
                    dateParams={dateParams}
                    selectedFacility={selectedFacility}
                    rangeLabel={rangeLabel}
                    scopeLabel={scopeLabel}
                />
            )}
        </InsightsShell>
    );
}
