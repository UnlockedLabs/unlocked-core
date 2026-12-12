import { useEffect, useState } from 'react';
import { SubmitHandler, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckIcon, XMarkIcon } from '@heroicons/react/24/solid';
import API from '@/api/api';
import { AuthResponse, ServerResponseOne, Timezones } from '@/types';
import { changePasswordSchema, ChangePasswordInput } from '@/lib/validation';
import { AUTHCALLBACK, fetchUser } from '@/auth/useAuth';
import { useNavigate } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage
} from '@/components/ui/form';
import { Loader2 } from 'lucide-react';

// The browser's timezone, when it's one a facility can have. The server uses
// it only for Central Office, on SuperAdmin's first login.
function getDefaultTimezone(): string {
    const allowed = Object.values(Timezones) as string[];
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return allowed.includes(browserTz) ? browserTz : Timezones.CST;
}

export default function ChangePasswordForm() {
    const navigate = useNavigate();
    const [errorMessage, setErrorMessage] = useState('');
    const [processing, setProcessing] = useState(false);

    const form = useForm<ChangePasswordInput>({
        resolver: zodResolver(changePasswordSchema),
        defaultValues: { password: '', confirm: '' }
    });
    const { control, handleSubmit, reset } = form;

    useEffect(() => {
        const getUser = async () => {
            const authUser = await fetchUser();
            if (!authUser?.password_reset) {
                void navigate(AUTHCALLBACK);
            }
        };
        void getUser();
    }, [navigate]);

    const password = useWatch({ control, name: 'password' });
    const confirm = useWatch({ control, name: 'confirm' });

    const isLengthValid = password && password.length >= 8;
    const hasNumber = /\d/.test(password);
    const passwordsMatch = !!password && password === confirm;

    const submit: SubmitHandler<ChangePasswordInput> = async (data) => {
        setErrorMessage('');
        setProcessing(true);
        const response = (await API.post<
            AuthResponse,
            ChangePasswordInput & { timezone: string }
        >('reset-password', {
            ...data,
            timezone: getDefaultTimezone()
        })) as ServerResponseOne<AuthResponse>;
        if (response.success) {
            // This form renders outside AuthProvider (reset-password is a
            // public route), so there's no context user to update here — a
            // client-side navigate() would carry the stale pre-reset user
            // (password_reset:true, possibly incomplete feature_access) into
            // the authenticated shell. A hard navigation remounts AuthProvider
            // and fetches the current user fresh.
            window.location.href = response.data.redirect_to;
        } else {
            setErrorMessage(
                'Your passwords did not pass validation, please check that they match and are 8 or more characters with at least 1 number.'
            );
            reset();
        }
        setProcessing(false);
    };

    const ValidationItem = ({
        valid,
        text
    }: {
        valid: boolean;
        text: string;
    }) => (
        <p
            className={`flex items-center gap-1 ${valid ? 'text-green-700' : 'text-destructive'}`}
        >
            {valid ? (
                <CheckIcon className="size-5" />
            ) : (
                <XMarkIcon className="size-5" />
            )}
            {text}
        </p>
    );

    return (
        <Form {...form}>
            <form
                onSubmit={(e) => {
                    void handleSubmit(submit)(e);
                }}
            >
                <FormField
                    control={control}
                    name="password"
                    render={({ field }) => (
                        <FormItem className="space-y-2">
                            <FormLabel className="text-foreground">
                                New password
                            </FormLabel>
                            <FormControl>
                                <Input
                                    type="password"
                                    maxLength={50}
                                    autoComplete="new-password"
                                    autoFocus
                                    {...field}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <div className="mt-2 text-sm space-y-1">
                    <ValidationItem
                        valid={!!isLengthValid}
                        text="Password is 8 or more characters"
                    />
                    <ValidationItem
                        valid={hasNumber}
                        text="Password includes at least one number"
                    />
                </div>

                <FormField
                    control={control}
                    name="confirm"
                    render={({ field }) => (
                        <FormItem className="space-y-2 mt-4">
                            <FormLabel className="text-foreground">
                                Confirm password
                            </FormLabel>
                            <FormControl>
                                <Input
                                    type="password"
                                    maxLength={50}
                                    autoComplete="new-password"
                                    {...field}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <div className="mt-2 text-sm">
                    <ValidationItem
                        valid={passwordsMatch}
                        text="Passwords match"
                    />
                </div>

                {errorMessage && (
                    <p className="mt-3 text-sm text-destructive">
                        {errorMessage}
                    </p>
                )}

                <div className="flex items-center justify-end mt-6">
                    <Button
                        type="submit"
                        disabled={processing}
                        className="btn-gold"
                    >
                        {processing ? (
                            <Loader2 className="size-4 animate-spin" />
                        ) : (
                            'Reset Password'
                        )}
                    </Button>
                </div>
            </form>
        </Form>
    );
}
