import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface ProgramCostFieldProps {
    label: string;
    value: string;
    disabled: boolean;
    type?: 'date';
    numeric?: boolean;
    /** The small variant used in the fill-all bar. */
    compact?: boolean;
    onChange: (value: string) => void;
}

export function ProgramCostField({
    label,
    value,
    disabled,
    type,
    numeric,
    compact,
    onChange
}: ProgramCostFieldProps) {
    const id = useId();
    return (
        <div className="space-y-1.5">
            <Label
                htmlFor={id}
                className={
                    compact
                        ? 'text-xs font-normal text-muted-foreground'
                        : undefined
                }
            >
                {label}
            </Label>
            <Input
                id={id}
                type={type}
                className={compact ? 'w-28' : undefined}
                inputMode={type ? undefined : numeric ? 'numeric' : 'decimal'}
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}
