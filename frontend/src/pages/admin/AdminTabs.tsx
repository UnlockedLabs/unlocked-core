import { useLocation, useNavigate } from 'react-router-dom';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isSysAdmin, useAuth } from '@/auth/useAuth';

// Admins and their user groups share the Admins page. Only system admins
// manage groups, so other admins see no tabs.
export default function AdminTabs() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    if (!user || !isSysAdmin(user)) return null;

    return (
        <Tabs
            value={
                pathname.startsWith('/admins')
                    ? '/admins'
                    : '/permission-groups'
            }
            onValueChange={(path) => navigate(path)}
        >
            <TabsList className="bg-white border border-gray-200 p-1 h-auto gap-1">
                <TabsTrigger value="/admins" className="tab-trigger-brand">
                    Admins
                </TabsTrigger>
                <TabsTrigger
                    value="/permission-groups"
                    className="tab-trigger-brand"
                >
                    User Groups
                </TabsTrigger>
            </TabsList>
        </Tabs>
    );
}
