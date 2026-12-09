import { Navigate } from 'react-router-dom';
import { useAuth, isAdministrator, isSysAdmin } from '@/auth/useAuth';

// /learning-platforms sends each user to their own Learning Platforms page.
export default function LearningPlatformsLanding() {
    const { user } = useAuth();
    return (
        <Navigate
            replace
            to={
                !user || !isAdministrator(user)
                    ? '/learning-platforms/my-learning'
                    : isSysAdmin(user)
                      ? '/learning-platforms/setup'
                      : '/learning-platforms/enrollment'
            }
        />
    );
}
