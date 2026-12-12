import { useFormContext } from 'react-hook-form';
import {
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { CostFormInput } from '@/lib/validation';

type AmountField = 'seats' | 'price' | 'amount';

/** The cost form's text inputs: the statewide amounts, the dates, and each
 * facility row's amounts. */
export type CostTextField =
    | AmountField
    | 'startDate'
    | 'endDate'
    | `rows.${number}.${AmountField}`;

interface ProgramCostFieldProps {
    name: CostTextField;
    label: string;
    /** Keeps the label for screen readers only, as in the facility rows. */
    hideLabel?: boolean;
    disabled: boolean;
    type?: 'date';
    numeric?: boolean;
    className?: string;
    /** Runs after the form takes the new value. */
    onChange?: (value: string) => void;
}

export function ProgramCostField({
    name,
    label,
    hideLabel,
    disabled,
    type,
    numeric,
    className,
    onChange
}: ProgramCostFieldProps) {
    const { control } = useFormContext<CostFormInput>();
    return (
        <FormField
            control={control}
            name={name}
            render={({ field }) => (
                <FormItem className={cn(hideLabel && 'gap-1', className)}>
                    <FormLabel className={cn(hideLabel && 'sr-only')}>
                        {label}
                    </FormLabel>
                    <FormControl>
                        <Input
                            {...field}
                            type={type}
                            inputMode={
                                type
                                    ? undefined
                                    : numeric
                                      ? 'numeric'
                                      : 'decimal'
                            }
                            disabled={disabled}
                            onChange={(e) => {
                                field.onChange(e);
                                onChange?.(e.target.value);
                            }}
                        />
                    </FormControl>
                    <FormMessage className={cn(hideLabel && 'text-xs')} />
                </FormItem>
            )}
        />
    );
}
