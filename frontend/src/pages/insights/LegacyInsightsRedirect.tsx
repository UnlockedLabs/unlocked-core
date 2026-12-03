import { Navigate, useLocation } from 'react-router-dom';
import {
    KNOWLEDGE_CENTER_INSIGHTS_PATH,
    PLATFORM_INSIGHTS_PATH,
    PROGRAM_INSIGHTS_PATH
} from './insightsPaths';

// The old tab values on /operational-insights, mapped to their new pages.
const TAB_PATHS: Record<string, string> = {
    overview: PLATFORM_INSIGHTS_PATH,
    'knowledge-center': KNOWLEDGE_CENTER_INSIGHTS_PATH,
    programs: PROGRAM_INSIGHTS_PATH
};

// /operational-insights opens Platform Insights. A link that named an old tab
// (?tab=programs or #programs) opens that tab's new page; the new page's own
// route guard still decides access.
export default function LegacyInsightsRedirect() {
    const { search, hash } = useLocation();
    const tab =
        new URLSearchParams(search).get('tab') ?? hash.replace(/^#/, '');
    return <Navigate to={TAB_PATHS[tab] ?? PLATFORM_INSIGHTS_PATH} replace />;
}
