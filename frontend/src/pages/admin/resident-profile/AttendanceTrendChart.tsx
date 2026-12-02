import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip
} from 'recharts';
import { BRAND } from '@/lib/brand';
import { deniedMessage } from '@/types';

interface AttendanceTrendChartProps {
    data: { week: string; rate: number }[];
    canView: boolean;
}

export function AttendanceTrendChart({
    data,
    canView
}: AttendanceTrendChartProps) {
    const chartData = data.map((d, i) => ({
        ...d,
        week: `Week ${i + 1}`,
        rate: Math.round(d.rate)
    }));

    if (!canView || data.length === 0) {
        return (
            <div className="card-block p-5 mb-6">
                <h3 className="text-base font-semibold text-brand-dark mb-2">
                    Attendance Trend
                </h3>
                <p className="text-sm text-gray-500">
                    {canView
                        ? 'No attendance data available'
                        : deniedMessage({
                              screen: 'program_attendance',
                              action: 'view'
                          })}
                </p>
            </div>
        );
    }

    return (
        <div className="card-block p-5 mb-6">
            <h3 className="text-base font-semibold text-brand-dark mb-2">
                Attendance Trend
            </h3>
            <p className="text-sm text-gray-600 mb-3">
                Weekly attendance rate over the last 8 weeks
            </p>
            <ResponsiveContainer width="100%" height={160}>
                <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis
                        dataKey="week"
                        tick={{ fontSize: 12, fill: '#6B7280' }}
                        tickLine={{ stroke: '#E5E7EB' }}
                    />
                    <YAxis
                        tick={{ fontSize: 12, fill: '#6B7280' }}
                        tickLine={{ stroke: '#E5E7EB' }}
                        domain={[0, 100]}
                        tickFormatter={(value: number) =>
                            `${Math.round(value)}%`
                        }
                    />
                    <Tooltip
                        contentStyle={{
                            backgroundColor: '#fff',
                            border: '1px solid #E5E7EB',
                            borderRadius: '6px',
                            fontSize: '12px'
                        }}
                        formatter={(value: number) => `${Math.round(value)}%`}
                    />
                    <Line
                        type="monotone"
                        dataKey="rate"
                        stroke={BRAND}
                        strokeWidth={2}
                        dot={{ fill: BRAND, r: 4 }}
                        name="Attendance Rate (%)"
                    />
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
}
