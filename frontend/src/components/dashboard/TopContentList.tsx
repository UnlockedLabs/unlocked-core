import { OpenContentItem } from '@/types';
import { ExternalLink } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { decodeHtmlEntities } from '@/lib/decodeHtmlEntities';
import { clickableProps } from '@/lib/a11y';
import { toExternalUrl } from '@/lib/utils';

interface TopContentListProps {
    heading: string;
    items: OpenContentItem[];
    onViewAll: () => void;
}

function ContentRow({ item }: { item: OpenContentItem }) {
    const navigate = useNavigate();
    const title = decodeHtmlEntities(item.title);
    const providerName = decodeHtmlEntities(item.provider_name ?? '');

    const handleClick = () => {
        if (item.content_type === 'video') {
            void navigate(`/viewer/videos/${item.content_id}`);
        } else if (item.content_type === 'library') {
            void navigate(`/viewer/libraries/${item.content_id}`);
        } else {
            window.open(
                toExternalUrl(item.url),
                '_blank',
                'noopener,noreferrer'
            );
        }
    };

    return (
        <div
            {...clickableProps(handleClick)}
            className="flex items-center gap-3 p-3 rounded-lg border border-border bg-card hover:shadow-md transition-shadow cursor-pointer"
        >
            {item.thumbnail_url ? (
                <img
                    src={item.thumbnail_url}
                    alt={title}
                    className="w-10 h-10 rounded object-cover shrink-0"
                />
            ) : (
                <div className="w-10 h-10 rounded bg-muted shrink-0" />
            )}
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate">
                    {title}
                </p>
                {providerName && (
                    <p className="text-xs text-muted-foreground truncate">
                        {providerName}
                    </p>
                )}
            </div>
        </div>
    );
}

export default function TopContentList({
    heading,
    items,
    onViewAll
}: TopContentListProps) {
    return (
        <div className="bg-card rounded-lg border border-border p-5">
            <h3 className="text-lg font-semibold text-foreground mb-3">
                {heading}
            </h3>
            <div className="space-y-2">
                {items.map((item) => (
                    <ContentRow
                        key={`${item.content_id}-${item.url}`}
                        item={item}
                    />
                ))}
            </div>
            {items.length < 5 && (
                <button
                    onClick={onViewAll}
                    className="flex items-center gap-2 mt-3 text-sm text-brand hover:underline"
                >
                    <ExternalLink className="size-4" />
                    Explore other content
                </button>
            )}
        </div>
    );
}
